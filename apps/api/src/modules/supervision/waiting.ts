import { aiAgent, db, issue, issueWaiting, projectMember, user } from '@repo/db';
import { and, eq, exists, isNull, notExists, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { HttpError, iso } from '#shared/lib';

export interface WaitingDto {
  id: number;
  issueId: number;
  waitingOnUserId: string | null;
  waitingOnName: string | null;
  waitingOnText: string;
  note: string;
  since: string;
}

const openFor = (issueId: number) =>
  and(eq(issueWaiting.issueId, issueId), isNull(issueWaiting.resolvedAt));

export function openWaitingExists(issueId: AnyPgColumn): SQL {
  return exists(
    db
      .select({ one: sql`1` })
      .from(issueWaiting)
      .where(and(eq(issueWaiting.issueId, issueId), isNull(issueWaiting.resolvedAt))),
  );
}

// What a board card shows of an open waiting row: the member's name, or the free text.
export interface BoardWaiting {
  name: string | null;
  text: string;
}

export async function attachBoardWaiting<T extends { id: number }>(
  issues: T[],
  projectId: number,
): Promise<(T & { waiting: BoardWaiting | null })[]> {
  const rows = await db
    .select({ issueId: issueWaiting.issueId, name: user.name, text: issueWaiting.waitingOnText })
    .from(issueWaiting)
    .innerJoin(issue, eq(issue.id, issueWaiting.issueId))
    .leftJoin(user, eq(user.id, issueWaiting.waitingOnUserId))
    .where(and(eq(issue.projectId, projectId), isNull(issueWaiting.resolvedAt)));
  const byIssue = new Map(rows.map((r) => [r.issueId, { name: r.name, text: r.text }]));
  return issues.map((row) => ({ ...row, waiting: byIssue.get(row.id) ?? null }));
}

export async function getWaiting(issueId: number): Promise<WaitingDto | null> {
  const [row] = await db
    .select({ w: issueWaiting, name: user.name })
    .from(issueWaiting)
    .leftJoin(user, eq(user.id, issueWaiting.waitingOnUserId))
    .where(openFor(issueId));
  if (!row) return null;
  const { w } = row;
  return {
    id: w.id,
    issueId: w.issueId,
    waitingOnUserId: w.waitingOnUserId,
    waitingOnName: row.name,
    waitingOnText: w.waitingOnText,
    note: w.note,
    since: iso(w.createdAt),
  };
}

// An AI agent acts as a bot user, so only a member that is not an agent is a person. A
// deactivated account cannot answer, so nobody can ask or wait on it.
export async function assertHumanMember(
  projectId: number,
  userId: string,
  field = 'waitingOnUserId',
): Promise<void> {
  const [member] = await db
    .select({ userId: projectMember.userId })
    .from(projectMember)
    .innerJoin(user, eq(user.id, projectMember.userId))
    .where(
      and(
        eq(projectMember.projectId, projectId),
        eq(projectMember.userId, userId),
        sql`${user.active} is not false`,
        notExists(db.select({ one: aiAgent.id }).from(aiAgent).where(eq(aiAgent.userId, userId))),
      ),
    );
  if (!member) throw new HttpError(400, `${field} must be a member of the project`);
}

// Updates the open row in place, so an omitted field keeps its value.
export async function setWaiting(
  issueId: number,
  projectId: number,
  actorUserId: string,
  input: { waitingOnUserId?: string | null; waitingOnText?: string; note?: string },
): Promise<WaitingDto> {
  const [current] = await db.select().from(issueWaiting).where(openFor(issueId));
  const waitingOnUserId =
    input.waitingOnUserId === undefined
      ? (current?.waitingOnUserId ?? null)
      : input.waitingOnUserId;
  const waitingOnText = input.waitingOnText?.trim() ?? current?.waitingOnText ?? '';
  const note = input.note ?? current?.note ?? '';
  if (!waitingOnUserId && !waitingOnText)
    throw new HttpError(400, 'Name a person or give text to wait on');
  if (waitingOnUserId) await assertHumanMember(projectId, waitingOnUserId);
  const values = { waitingOnUserId, waitingOnText, note };
  await db
    .insert(issueWaiting)
    .values({ issueId, createdByUserId: actorUserId, ...values })
    .onConflictDoUpdate({
      target: issueWaiting.issueId,
      targetWhere: isNull(issueWaiting.resolvedAt),
      set: values,
    });
  return (await getWaiting(issueId))!;
}

export async function clearWaiting(issueId: number): Promise<void> {
  await db.update(issueWaiting).set({ resolvedAt: new Date() }).where(openFor(issueId));
}

export async function getIssueProjectId(id: number): Promise<number | null> {
  const [row] = await db.select({ projectId: issue.projectId }).from(issue).where(eq(issue.id, id));
  return row?.projectId ?? null;
}
