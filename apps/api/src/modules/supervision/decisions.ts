import { db, decisionRequest, notification, projectMember, user } from '@repo/db';
import { and, count, desc, eq, inArray, isNull } from 'drizzle-orm';
import { isAccountDeactivated } from '@repo/auth';
import { HttpError, iso } from '#shared/lib';
import { createComment } from '#modules/issues/activity';
import { autoWatchIssue } from '#modules/issues/watchers';
import { notifyDecision } from '#modules/notifications/service';
import { emitWebhookEvents } from '#modules/webhooks/emit';
import type { WebhookEventType } from '#modules/webhooks/service';
import { issueRefs, type SupervisionIssueRef } from './service';
import { assertHumanMember } from './waiting';

export type DecisionStatus = 'open' | 'answered' | 'withdrawn';

const LIST_LIMIT = 100;
const OPEN_PER_PAIR = 20;

export interface DecisionResponse {
  id: number;
  projectId: number;
  issue: SupervisionIssueRef;
  askedUserId: string;
  askedByUserId: string | null;
  question: string;
  options: string[];
  status: DecisionStatus;
  answer: string;
  answeredByUserId: string | null;
  answeredAt: string | null;
  createdAt: string;
}

type DecisionRow = typeof decisionRequest.$inferSelect;

async function toDtos(rows: DecisionRow[]): Promise<DecisionResponse[]> {
  const refs = await issueRefs([...new Set(rows.map((r) => r.issueId))]);
  return rows.flatMap((r) => {
    const issue = refs.get(r.issueId);
    if (!issue) return [];
    return {
      id: r.id,
      projectId: r.projectId,
      issue,
      askedUserId: r.askedUserId,
      askedByUserId: r.askedByUserId,
      question: r.question,
      options: r.options,
      status: r.status as DecisionStatus,
      answer: r.answer,
      answeredByUserId: r.answeredByUserId,
      answeredAt: r.answeredAt ? iso(r.answeredAt) : null,
      createdAt: iso(r.createdAt),
    };
  });
}

// The payload names the decision and its status only: a question or an answer may be private.
function emitDecision(event: WebhookEventType, row: DecisionRow, actorUserId: string) {
  return emitWebhookEvents(
    row.projectId,
    event,
    async () => [
      {
        decision: {
          id: row.id,
          issueId: row.issueId,
          projectId: row.projectId,
          askedUserId: row.askedUserId,
          status: row.status,
        },
      },
    ],
    actorUserId,
  );
}

export async function listIssueDecisions(
  issueId: number,
  status?: DecisionStatus,
): Promise<DecisionResponse[]> {
  const rows = await db
    .select()
    .from(decisionRequest)
    .where(
      and(
        eq(decisionRequest.issueId, issueId),
        status ? eq(decisionRequest.status, status) : undefined,
      ),
    )
    .orderBy(desc(decisionRequest.id))
    .limit(LIST_LIMIT);
  return toDtos(rows);
}

// The latest decisions asked of the user in the given projects, newest first.
export async function listMyDecisions(
  userId: string,
  projectIds: number[],
  status: DecisionStatus = 'open',
): Promise<DecisionResponse[]> {
  if (projectIds.length === 0) return [];
  const rows = await db
    .select()
    .from(decisionRequest)
    .where(
      and(
        eq(decisionRequest.askedUserId, userId),
        eq(decisionRequest.status, status),
        inArray(decisionRequest.projectId, projectIds),
      ),
    )
    .orderBy(desc(decisionRequest.id))
    .limit(LIST_LIMIT);
  return toDtos(rows);
}

export async function getDecisionProjectId(id: number): Promise<number | null> {
  const [row] = await db
    .select({ projectId: decisionRequest.projectId })
    .from(decisionRequest)
    .where(eq(decisionRequest.id, id));
  return row?.projectId ?? null;
}

export async function askDecision(input: {
  issueId: number;
  projectId: number;
  askedByUserId: string;
  askedUserId: string;
  question: string;
  options?: string[];
}): Promise<DecisionResponse> {
  if (input.askedUserId === input.askedByUserId) throw new HttpError(400, 'Ask someone else');
  const question = input.question.trim();
  const options = (input.options ?? []).map((o) => o.trim());
  if (!question) throw new HttpError(400, 'question must not be empty');
  if (options.some((o) => !o)) throw new HttpError(400, 'options must not be empty');
  await assertHumanMember(input.projectId, input.askedUserId, 'askedUserId');
  const [open] = await db
    .select({ n: count() })
    .from(decisionRequest)
    .where(
      and(
        eq(decisionRequest.askedByUserId, input.askedByUserId),
        eq(decisionRequest.askedUserId, input.askedUserId),
        eq(decisionRequest.status, 'open'),
      ),
    );
  if (open!.n >= OPEN_PER_PAIR) throw new HttpError(400, 'Too many open decisions for this person');
  const [row] = await db
    .insert(decisionRequest)
    .values({
      projectId: input.projectId,
      issueId: input.issueId,
      askedUserId: input.askedUserId,
      askedByUserId: input.askedByUserId,
      question,
      options,
    })
    .returning();
  // The asker hears the answer as a comment on the issue.
  await autoWatchIssue(input.projectId, input.issueId, [input.askedByUserId]);
  await notifyDecision(row!);
  await emitDecision('decision.created', row!, input.askedByUserId);
  return (await toDtos([row!]))[0]!;
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const lockDecision = (tx: Tx, id: number) =>
  tx.select().from(decisionRequest).where(eq(decisionRequest.id, id)).for('update');

const readNotifications = (tx: Tx, id: number) =>
  tx
    .update(notification)
    .set({ readAt: new Date() })
    .where(and(eq(notification.decisionId, id), isNull(notification.readAt)));

export async function answerDecision(
  decisionId: number,
  userId: string,
  answer: string,
): Promise<DecisionResponse> {
  const text = answer.trim();
  if (!text) throw new HttpError(400, 'answer must not be empty');
  const done = await db.transaction(async (tx) => {
    const [row] = await lockDecision(tx, decisionId);
    if (!row) throw new HttpError(404, 'Decision not found');
    if (row.askedUserId !== userId) throw new HttpError(403, 'Only the asked person can answer');
    const [member] = await tx
      .select({ active: user.active })
      .from(projectMember)
      .innerJoin(user, eq(user.id, projectMember.userId))
      .where(and(eq(projectMember.projectId, row.projectId), eq(projectMember.userId, userId)));
    if (!member) throw new HttpError(403, 'You are no longer a member of the project');
    if (isAccountDeactivated(member)) throw new HttpError(403, 'This account is deactivated');
    if (row.status !== 'open') throw new HttpError(409, `Decision already ${row.status}`);
    if (row.options.length > 0 && !row.options.includes(text))
      throw new HttpError(400, 'answer must be one of the options');
    const [updated] = await tx
      .update(decisionRequest)
      .set({
        status: 'answered',
        answer: text,
        answeredByUserId: userId,
        answeredAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(decisionRequest.id, decisionId))
      .returning();
    await readNotifications(tx, decisionId);
    return updated!;
  });
  const quoted = done.question
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');
  // The decision is answered whether or not the comment lands. The quote is the asker's
  // text, so its handles must not reach anyone in the answerer's name.
  try {
    await createComment({
      issueId: done.issueId,
      actorUserId: userId,
      body: `**Decision:** ${text}\n\n${quoted}`,
      mentions: false,
    });
  } catch (err) {
    console.error('[decisions] answer comment failed:', err);
  }
  await emitDecision('decision.answered', done, userId);
  return (await toDtos([done]))[0]!;
}

export async function withdrawDecision(
  decisionId: number,
  userId: string,
): Promise<DecisionResponse> {
  const done = await db.transaction(async (tx) => {
    const [row] = await lockDecision(tx, decisionId);
    if (!row) throw new HttpError(404, 'Decision not found');
    if (row.askedUserId !== userId && row.askedByUserId !== userId)
      throw new HttpError(403, 'Only the asker or the asked person can withdraw');
    if (row.status !== 'open') throw new HttpError(409, `Decision already ${row.status}`);
    const [updated] = await tx
      .update(decisionRequest)
      .set({ status: 'withdrawn', updatedAt: new Date() })
      .where(eq(decisionRequest.id, decisionId))
      .returning();
    await readNotifications(tx, decisionId);
    return updated!;
  });
  await emitDecision('decision.withdrawn', done, userId);
  return (await toDtos([done]))[0]!;
}
