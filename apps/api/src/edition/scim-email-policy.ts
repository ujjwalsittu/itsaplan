import { getAuthSettings, inviteValidSince, registrationEmailAllowed } from '@repo/auth';
import { db, scimUser, team, teamInvite, teamMember, user, workspaceManager } from '@repo/db';
import { and, eq, exists, gte, or, sql } from 'drizzle-orm';
import type { ScimEmailPolicy } from '#modules/scim/email-policy';

// Any account owner may run a workspace provider, so it gets no more than an invite gives:
// an existing account is linked only once it is in the workspace, and a new account passes
// the instance's registration gate. An invite-only instance admits an address this
// workspace invited. The instance's provider is god's and keeps the default.
export const workspaceScimEmailPolicy: ScimEmailPolicy = async (workspaceId, email) => {
  if (workspaceId === null) return true;
  const [account] = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(sql`lower(${user.email})`, email));
  if (account) return inWorkspace(workspaceId, account.id);

  const settings = await getAuthSettings();
  if (settings.registration === 'closed') return false;
  if (!(await registrationEmailAllowed(email))) return false;
  return settings.registration === 'open' || invitedBy(workspaceId, email);
};

async function inWorkspace(workspaceId: number, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ n: sql`1` })
    .from(user)
    .where(
      and(
        eq(user.id, userId),
        or(
          exists(
            db
              .select({ n: sql`1` })
              .from(teamMember)
              .innerJoin(team, eq(team.id, teamMember.teamId))
              .where(and(eq(teamMember.userId, userId), eq(team.workspaceId, workspaceId))),
          ),
          exists(
            db
              .select({ n: sql`1` })
              .from(workspaceManager)
              .where(
                and(
                  eq(workspaceManager.userId, userId),
                  eq(workspaceManager.workspaceId, workspaceId),
                ),
              ),
          ),
          exists(
            db
              .select({ n: sql`1` })
              .from(scimUser)
              .where(and(eq(scimUser.userId, userId), eq(scimUser.workspaceId, workspaceId))),
          ),
        ),
      ),
    );
  return Boolean(row);
}

async function invitedBy(workspaceId: number, email: string): Promise<boolean> {
  const since = await inviteValidSince();
  const [row] = await db
    .select({ id: teamInvite.id })
    .from(teamInvite)
    .innerJoin(team, eq(team.id, teamInvite.teamId))
    .where(
      and(
        eq(team.workspaceId, workspaceId),
        eq(teamInvite.email, email),
        eq(teamInvite.status, 'pending'),
        since ? gte(teamInvite.createdAt, since) : undefined,
      ),
    )
    .limit(1);
  return Boolean(row);
}
