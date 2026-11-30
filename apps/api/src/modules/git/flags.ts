import { db, issue, issueDevelopmentCheck, issueDevelopmentLink } from '@repo/db';
import { and, eq, exists, or, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

// The two development flags an issue shows on its card and in its panel. Only open pull
// requests count; a draft is open too.
interface DevelopmentFlags {
  checksFailing: boolean;
  changesRequested: boolean;
}

const openPullRequestOf = (issueId: AnyPgColumn) =>
  and(
    eq(issueDevelopmentLink.issueId, issueId),
    eq(issueDevelopmentLink.kind, 'pull_request'),
    eq(issueDevelopmentLink.state, 'open'),
  );

// A failed pipeline, or a failed check on the pull request's current head commit.
export function checksFailingExists(issueId: AnyPgColumn): SQL<boolean> {
  return exists(
    db
      .select({ one: sql`1` })
      .from(issueDevelopmentLink)
      .where(
        and(
          openPullRequestOf(issueId),
          or(
            eq(issueDevelopmentLink.pipelineStatus, 'failed'),
            exists(
              db
                .select({ one: sql`1` })
                .from(issueDevelopmentCheck)
                .where(
                  and(
                    eq(issueDevelopmentCheck.developmentLinkId, issueDevelopmentLink.id),
                    eq(issueDevelopmentCheck.headSha, issueDevelopmentLink.headSha),
                    eq(issueDevelopmentCheck.status, 'failed'),
                  ),
                ),
            ),
          ),
        ),
      ),
  ).mapWith(Boolean) as SQL<boolean>;
}

export function changesRequestedExists(issueId: AnyPgColumn): SQL<boolean> {
  return exists(
    db
      .select({ one: sql`1` })
      .from(issueDevelopmentLink)
      .where(
        and(openPullRequestOf(issueId), eq(issueDevelopmentLink.reviewState, 'changes_requested')),
      ),
  ).mapWith(Boolean) as SQL<boolean>;
}

export async function attachDevelopmentFlags<T extends { id: number }>(
  issues: T[],
  projectId: number,
): Promise<(T & DevelopmentFlags)[]> {
  const rows = await db
    .select({
      id: issue.id,
      checksFailing: checksFailingExists(issue.id),
      changesRequested: changesRequestedExists(issue.id),
    })
    .from(issue)
    .where(
      and(
        eq(issue.projectId, projectId),
        exists(
          db
            .select({ one: sql`1` })
            .from(issueDevelopmentLink)
            .where(openPullRequestOf(issue.id)),
        ),
      ),
    );
  const byIssue = new Map(rows.map((row) => [row.id, row]));
  return issues.map((row) => ({
    ...row,
    checksFailing: byIssue.get(row.id)?.checksFailing ?? false,
    changesRequested: byIssue.get(row.id)?.changesRequested ?? false,
  }));
}
