import {
  aiAgent,
  briefVisit,
  db,
  decisionRequest,
  issue,
  issueActivity,
  issueStatus,
  milestone,
  notification,
  project,
  projectColumn,
  projectUpdate,
  user,
} from '@repo/db';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';
import { iso } from '#shared/lib';
import { blockedIssues, type BlockedRow } from './blocked';
import { projectHealthRows, type ProjectHealthRow } from './project-updates';
import { issueRefs, userLocalDate, type SupervisionIssueRef } from './service';

const DAY_MS = 86_400_000;
const MAX_WINDOW_DAYS = 7;
const MENTION_DAYS = 14;
const MILESTONE_DAYS = 7;
const PROJECT_UPDATE_DAYS = 30;

export type NeedsMeWhy = 'decision' | 'mentioned' | 'assigned';

export interface NeedsMeRow {
  issue: SupervisionIssueRef;
  why: NeedsMeWhy;
  decisionId: number | null;
  due: string | null;
  overdue: boolean;
}

export interface DoneGroup {
  projectId: number;
  projectKey: string;
  items: {
    issue: SupervisionIssueRef;
    completedAt: string;
    by: { id: string; name: string; isAgent: boolean } | null;
  }[];
}

export interface MilestoneDueRow {
  id: number;
  title: string;
  projectId: number;
  projectKey: string;
  targetDate: string;
  open: number;
  total: number;
  assignedToMeOpen: number;
}

export interface BriefResponse {
  since: string;
  generatedAt: string;
  needsMe: NeedsMeRow[];
  blocked: BlockedRow[];
  done: DoneGroup[];
  milestonesDue: MilestoneDueRow[];
  projects: ProjectHealthRow[];
}

const RANK: Record<NeedsMeWhy, number> = { decision: 0, mentioned: 1, assigned: 2 };
const doneTypes = ['completed', 'canceled'];

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

// The last visit, but no more than 7 days back; a day back before the first visit.
async function briefSince(userId: string, now: Date): Promise<Date> {
  const [visit] = await db
    .select({ lastSeenAt: briefVisit.lastSeenAt })
    .from(briefVisit)
    .where(eq(briefVisit.userId, userId));
  if (!visit?.lastSeenAt) return new Date(now.getTime() - DAY_MS);
  return new Date(Math.max(visit.lastSeenAt.getTime(), now.getTime() - MAX_WINDOW_DAYS * DAY_MS));
}

// What changed and what needs the user, over the given projects only: callers pass the ids the
// user may read.
export async function briefFor(
  userId: string,
  { projectIds, now }: { projectIds: number[]; now: Date },
): Promise<BriefResponse> {
  const [since, today] = await Promise.all([briefSince(userId, now), userLocalDate(userId, now)]);
  const [needsMe, blocked, done, milestonesDue, projects] = await Promise.all([
    needsMeRows(userId, projectIds, now, today),
    blockedIssues(projectIds),
    doneGroups(projectIds, since),
    milestonesDueRows(userId, projectIds, today),
    activeProjects(projectIds, today),
  ]);
  return {
    since: iso(since),
    generatedAt: iso(now),
    needsMe,
    blocked,
    done,
    milestonesDue,
    projects,
  };
}

export async function markBriefSeen(userId: string): Promise<{ lastSeenAt: string }> {
  const [row] = await db
    .insert(briefVisit)
    .values({ userId, lastSeenAt: sql`now()` })
    .onConflictDoUpdate({ target: briefVisit.userId, set: { lastSeenAt: sql`now()` } })
    .returning({ lastSeenAt: briefVisit.lastSeenAt });
  return { lastSeenAt: iso(row!.lastSeenAt!) };
}

const openIssueIn = (projectIds: number[]) =>
  and(
    inArray(issue.projectId, projectIds),
    isNull(issue.archivedAt),
    notInArray(projectColumn.stateType, doneTypes),
  );

async function needsMeRows(
  userId: string,
  projectIds: number[],
  now: Date,
  today: string,
): Promise<NeedsMeRow[]> {
  if (projectIds.length === 0) return [];
  const open = openIssueIn(projectIds);
  const [assigned, mentioned, decisions] = await Promise.all([
    db
      .select({ issueId: issue.id })
      .from(issue)
      .innerJoin(projectColumn, eq(projectColumn.id, issue.columnId))
      .where(and(open, eq(issue.assigneeUserId, userId))),
    db
      .selectDistinct({ issueId: issue.id })
      .from(notification)
      .innerJoin(issue, eq(issue.id, notification.issueId))
      .innerJoin(projectColumn, eq(projectColumn.id, issue.columnId))
      .where(
        and(
          open,
          eq(notification.userId, userId),
          eq(notification.type, 'mentioned'),
          isNull(notification.readAt),
          gte(notification.createdAt, new Date(now.getTime() - MENTION_DAYS * DAY_MS)),
          or(isNull(notification.snoozedUntil), lt(notification.snoozedUntil, now)),
        ),
      ),
    db
      .select({ id: decisionRequest.id, issueId: decisionRequest.issueId })
      .from(decisionRequest)
      .innerJoin(issue, eq(issue.id, decisionRequest.issueId))
      .innerJoin(projectColumn, eq(projectColumn.id, issue.columnId))
      .where(
        and(
          open,
          inArray(decisionRequest.projectId, projectIds),
          eq(decisionRequest.askedUserId, userId),
          eq(decisionRequest.status, 'open'),
        ),
      )
      .orderBy(asc(decisionRequest.id)),
  ]);

  const why = new Map<number, { why: NeedsMeWhy; decisionId: number | null }>();
  for (const r of assigned) why.set(r.issueId, { why: 'assigned', decisionId: null });
  for (const r of mentioned) why.set(r.issueId, { why: 'mentioned', decisionId: null });
  for (const r of decisions)
    if (why.get(r.issueId)?.why !== 'decision')
      why.set(r.issueId, { why: 'decision', decisionId: r.id });

  const refs = await issueRefs([...why.keys()]);
  const milestoneIds = [...new Set([...refs.values()].flatMap((r) => r.milestoneId ?? []))];
  const targets = new Map(
    milestoneIds.length === 0
      ? []
      : (
          await db
            .select({ id: milestone.id, targetDate: milestone.targetDate })
            .from(milestone)
            .where(inArray(milestone.id, milestoneIds))
        ).map((m) => [m.id, m.targetDate]),
  );

  return [...why.entries()]
    .map(([id, w]) => {
      const ref = refs.get(id)!;
      const due =
        ref.dueDate ?? (ref.milestoneId != null ? (targets.get(ref.milestoneId) ?? null) : null);
      return { issue: ref, ...w, due, overdue: due != null && due < today };
    })
    .sort(
      (a, b) =>
        Number(b.overdue) - Number(a.overdue) ||
        Number(a.due == null) - Number(b.due == null) ||
        (a.due ?? '').localeCompare(b.due ?? '') ||
        RANK[a.why] - RANK[b.why] ||
        a.issue.id - b.issue.id,
    );
}

// Issues that entered a completed column after `since` and are still there.
async function doneGroups(projectIds: number[], since: Date): Promise<DoneGroup[]> {
  if (projectIds.length === 0) return [];
  const completedAt = sql<Date>`max(${issueStatus.enteredAt})`.mapWith(issueStatus.enteredAt);
  const rows = await db
    .select({ issueId: issue.id, completedAt })
    .from(issueStatus)
    .innerJoin(issue, eq(issue.id, issueStatus.issueId))
    .innerJoin(projectColumn, eq(projectColumn.id, issue.columnId))
    .where(
      and(
        inArray(issue.projectId, projectIds),
        isNull(issue.archivedAt),
        eq(projectColumn.stateType, 'completed'),
        eq(issueStatus.stateType, 'completed'),
        gt(issueStatus.enteredAt, since),
      ),
    )
    .groupBy(issue.id);
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.issueId);

  const movers = new Map(
    (
      await db
        .selectDistinctOn([issueActivity.issueId], {
          issueId: issueActivity.issueId,
          id: user.id,
          name: user.name,
          agentId: aiAgent.id,
        })
        .from(issueActivity)
        .innerJoin(user, eq(user.id, issueActivity.actorUserId))
        .leftJoin(aiAgent, eq(aiAgent.userId, user.id))
        .where(
          and(
            inArray(issueActivity.issueId, ids),
            eq(issueActivity.action, 'status'),
            sql`${issueActivity.payload}->'to'->>'stateType' = 'completed'`,
          ),
        )
        .orderBy(issueActivity.issueId, desc(issueActivity.createdAt), desc(issueActivity.id))
    ).map((m) => [m.issueId!, { id: m.id, name: m.name, isAgent: m.agentId != null }]),
  );

  const refs = await issueRefs(ids);
  const groups = new Map<number, DoneGroup>();
  for (const r of rows.sort(
    (a, b) => b.completedAt.getTime() - a.completedAt.getTime() || b.issueId - a.issueId,
  )) {
    const ref = refs.get(r.issueId)!;
    const group = groups.get(ref.projectId) ?? {
      projectId: ref.projectId,
      projectKey: ref.projectKey,
      items: [],
    };
    group.items.push({
      issue: ref,
      completedAt: iso(r.completedAt),
      by: movers.get(r.issueId) ?? null,
    });
    groups.set(ref.projectId, group);
  }
  return [...groups.values()].sort((a, b) => a.projectKey.localeCompare(b.projectKey));
}

// Milestones due within 7 days of the user's today, overdue ones included, that still have
// open issues.
async function milestonesDueRows(
  userId: string,
  projectIds: number[],
  today: string,
): Promise<MilestoneDueRow[]> {
  if (projectIds.length === 0) return [];
  const isOpen = sql`${issue.id} is not null and ${projectColumn.stateType} not in ('completed', 'canceled')`;
  const rows = await db
    .select({
      id: milestone.id,
      title: milestone.title,
      projectId: milestone.projectId,
      projectKey: project.key,
      targetDate: milestone.targetDate,
      total: sql<number>`count(${issue.id})::int`,
      open: sql<number>`(count(*) filter (where ${isOpen}))::int`,
      assignedToMeOpen: sql<number>`(count(*) filter (where ${isOpen} and ${issue.assigneeUserId} = ${userId}))::int`,
    })
    .from(milestone)
    .innerJoin(project, eq(project.id, milestone.projectId))
    .leftJoin(issue, and(eq(issue.milestoneId, milestone.id), isNull(issue.archivedAt)))
    .leftJoin(projectColumn, eq(projectColumn.id, issue.columnId))
    .where(
      and(
        inArray(milestone.projectId, projectIds),
        lte(milestone.targetDate, addDays(today, MILESTONE_DAYS)),
      ),
    )
    .groupBy(milestone.id, project.key)
    .orderBy(asc(milestone.targetDate), asc(milestone.title));
  return rows.flatMap((r) => (r.open > 0 ? [{ ...r, targetDate: r.targetDate! }] : []));
}

// The projects with open issues or an update in the last 30 days.
async function activeProjects(projectIds: number[], today: string): Promise<ProjectHealthRow[]> {
  if (projectIds.length === 0) return [];
  const active = await db
    .select({ id: project.id })
    .from(project)
    .where(
      and(
        inArray(project.id, projectIds),
        or(
          sql`exists (
            select 1 from ${issue}
            inner join ${projectColumn} on ${projectColumn.id} = ${issue.columnId}
            where ${issue.projectId} = ${project.id}
              and ${issue.archivedAt} is null
              and ${projectColumn.stateType} not in ('completed', 'canceled')
          )`,
          sql`exists (
            select 1 from ${projectUpdate}
            where ${projectUpdate.projectId} = ${project.id}
              and ${projectUpdate.createdAt} > now() - make_interval(days => ${PROJECT_UPDATE_DAYS})
          )`,
        ),
      ),
    );
  return projectHealthRows(
    active.map((p) => p.id),
    { today },
  );
}
