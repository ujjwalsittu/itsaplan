import { db, issue, issueLink, projectColumn } from '@repo/db';
import { and, eq, exists, isNull, notInArray, sql, type SQL } from 'drizzle-orm';
import { alias, type AnyPgColumn } from 'drizzle-orm/pg-core';

// A blocker holds an issue up until it is archived or in a completed or canceled column.
export const openBlocker = (archivedAt: AnyPgColumn, stateType: AnyPgColumn): SQL =>
  and(
    eq(issueLink.kind, 'blocks'),
    isNull(archivedAt),
    notInArray(stateType, ['completed', 'canceled']),
  )!;

export function openBlockerExists(issueId: AnyPgColumn): SQL {
  const blocker = alias(issue, 'blocker');
  const blockerColumn = alias(projectColumn, 'blocker_column');
  return exists(
    db
      .select({ one: sql`1` })
      .from(issueLink)
      .innerJoin(blocker, eq(blocker.id, issueLink.sourceIssueId))
      .innerJoin(blockerColumn, eq(blockerColumn.id, blocker.columnId))
      .where(
        and(
          eq(issueLink.targetIssueId, issueId),
          openBlocker(blocker.archivedAt, blockerColumn.stateType),
        ),
      ),
  );
}
