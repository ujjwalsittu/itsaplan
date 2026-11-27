import {
  db,
  issue,
  issueActivity,
  issueLink,
  issueWaiting,
  project,
  projectColumn,
  user,
} from '@repo/db';
import { and, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { iso } from '#shared/lib';
import { issueRefs, type SupervisionIssueRef } from './service';

export const STALE_DAYS = 7;
export const BLOCKED_LIMIT = 200;

export interface BlockedReason {
  kind: 'blocked_by' | 'waiting_on' | 'stale';
  detail: string;
  since: string;
  hidden?: boolean;
}

export interface BlockedRow {
  issue: SupervisionIssueRef;
  reasons: BlockedReason[];
}

// The open issues of the given readable projects that are held up: by an unfinished blocker, by a
// person or thing they wait on, or by no activity for STALE_DAYS while in progress. At most
// BLOCKED_LIMIT rows, in project and number order.
export async function blockedIssues(projectIds: number[]): Promise<BlockedRow[]> {
  if (projectIds.length === 0) return [];
  const open = and(
    inArray(issue.projectId, projectIds),
    isNull(issue.archivedAt),
    notInArray(projectColumn.stateType, ['completed', 'canceled']),
  );
  const reasons = new Map<number, BlockedReason[]>();
  const add = (issueId: number, reason: BlockedReason) =>
    reasons.set(issueId, [...(reasons.get(issueId) ?? []), reason]);

  const blocker = alias(issue, 'blocker');
  const blockerColumn = alias(projectColumn, 'blocker_column');
  const blockerProject = alias(project, 'blocker_project');
  const readable = new Set(projectIds);
  const blockers = await db
    .select({
      issueId: issue.id,
      since: issueLink.createdAt,
      blockerProjectId: blocker.projectId,
      key: blockerProject.key,
      sequence: blocker.sequenceNumber,
      title: blocker.title,
    })
    .from(issueLink)
    .innerJoin(issue, eq(issue.id, issueLink.targetIssueId))
    .innerJoin(projectColumn, eq(projectColumn.id, issue.columnId))
    .innerJoin(blocker, eq(blocker.id, issueLink.sourceIssueId))
    .innerJoin(blockerColumn, eq(blockerColumn.id, blocker.columnId))
    .innerJoin(blockerProject, eq(blockerProject.id, blocker.projectId))
    .where(
      and(
        open,
        eq(issueLink.kind, 'blocks'),
        isNull(blocker.archivedAt),
        notInArray(blockerColumn.stateType, ['completed', 'canceled']),
      ),
    );
  for (const b of blockers) {
    const visible = readable.has(b.blockerProjectId);
    add(b.issueId, {
      kind: 'blocked_by',
      detail: visible ? `${b.key}-${b.sequence} ${b.title}` : '',
      since: iso(b.since),
      ...(visible ? {} : { hidden: true }),
    });
  }

  const waits = await db
    .select({
      issueId: issue.id,
      since: issueWaiting.createdAt,
      text: issueWaiting.waitingOnText,
      name: user.name,
    })
    .from(issueWaiting)
    .innerJoin(issue, eq(issue.id, issueWaiting.issueId))
    .innerJoin(projectColumn, eq(projectColumn.id, issue.columnId))
    .leftJoin(user, eq(user.id, issueWaiting.waitingOnUserId))
    .where(and(open, isNull(issueWaiting.resolvedAt)));
  for (const w of waits)
    add(w.issueId, {
      kind: 'waiting_on',
      detail: w.name ?? (w.text || 'a removed person'),
      since: iso(w.since),
    });

  const lastActivity = sql<Date>`coalesce(max(${issueActivity.createdAt}), ${issue.createdAt})`;
  const stale = await db
    .select({ issueId: issue.id, last: lastActivity.mapWith(issue.createdAt) })
    .from(issue)
    .innerJoin(projectColumn, eq(projectColumn.id, issue.columnId))
    .leftJoin(issueActivity, eq(issueActivity.issueId, issue.id))
    .where(and(open, eq(projectColumn.stateType, 'started')))
    .groupBy(issue.id)
    .having(sql`${lastActivity} < now() - make_interval(days => ${STALE_DAYS})`);
  for (const s of stale)
    add(s.issueId, {
      kind: 'stale',
      detail: `No activity for ${STALE_DAYS} days`,
      since: iso(s.last),
    });

  const refs = await issueRefs([...reasons.keys()]);
  return [...reasons.entries()]
    .map(([id, list]) => ({ issue: refs.get(id)!, reasons: list }))
    .sort(
      (a, b) =>
        a.issue.projectKey.localeCompare(b.issue.projectKey) ||
        seq(a.issue.identifier) - seq(b.issue.identifier),
    )
    .slice(0, BLOCKED_LIMIT);
}

const seq = (identifier: string) => Number(identifier.slice(identifier.lastIndexOf('-') + 1));
