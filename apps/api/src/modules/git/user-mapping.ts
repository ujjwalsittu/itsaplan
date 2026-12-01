import {
  db,
  gitManagedRepository,
  gitProviderConnection,
  gitUserMapping,
  project,
  projectMember,
  user,
} from '@repo/db';
import { decryptSecret } from '@repo/crypto';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { HttpError } from '#shared/lib';
import {
  getGithubUserEmail,
  listGithubAssignees,
  type GitProvider,
  type ProviderConnectionInput,
} from './connections-provider';

// Which member a login of a connected provider account stands for. Synced assignees
// go through it in both directions.

export interface GitUserMappingDto {
  providerLogin: string;
  userId: string;
  name: string;
}

export interface GitUserMappingMember {
  userId: string;
  name: string;
  username: string | null;
}

export interface GitUserMappingSuggestion {
  providerLogin: string;
  // The member the login is mapped to now, or null.
  userId: string | null;
  // A member whose email is the login's public email, offered while it is unmapped.
  suggestedUserId: string | null;
}

// Logins read from the provider, and lookups of their emails, per request.
const SUGGESTION_LIMIT = 100;
const EMAIL_LOOKUPS_AT_ONCE = 5;

async function teamConnection(teamId: number, connectionId: number) {
  const [row] = await db
    .select()
    .from(gitProviderConnection)
    .where(
      and(eq(gitProviderConnection.id, connectionId), eq(gitProviderConnection.teamId, teamId)),
    )
    .limit(1);
  if (!row) throw new HttpError(404, 'Provider connection not found');
  return row;
}

// The members of the team's projects: who an issue of the team can be assigned to.
async function teamMembers(teamId: number): Promise<(GitUserMappingMember & { email: string })[]> {
  return db
    .selectDistinct({
      userId: user.id,
      name: user.name,
      username: user.username,
      email: user.email,
    })
    .from(projectMember)
    .innerJoin(project, eq(projectMember.projectId, project.id))
    .innerJoin(user, eq(projectMember.userId, user.id))
    .where(eq(project.teamId, teamId))
    .orderBy(asc(user.name), asc(user.id));
}

export async function listGitUserMappings(
  teamId: number,
  connectionId: number,
): Promise<GitUserMappingDto[]> {
  await teamConnection(teamId, connectionId);
  return db
    .select({
      providerLogin: gitUserMapping.providerLogin,
      userId: gitUserMapping.userId,
      name: user.name,
    })
    .from(gitUserMapping)
    .innerJoin(user, eq(gitUserMapping.userId, user.id))
    .where(eq(gitUserMapping.connectionId, connectionId))
    .orderBy(asc(sql`lower(${gitUserMapping.providerLogin})`));
}

// A login and a member each have one mapping per connection, so setting one replaces
// any mapping of either.
export async function setGitUserMapping(
  teamId: number,
  connectionId: number,
  input: { providerLogin: string; userId: string },
): Promise<GitUserMappingDto[]> {
  await teamConnection(teamId, connectionId);
  const providerLogin = input.providerLogin.trim();
  if (!providerLogin) throw new HttpError(400, 'providerLogin is required');
  const members = await teamMembers(teamId);
  if (!members.some((member) => member.userId === input.userId))
    throw new HttpError(400, "The user must be a member of one of the team's projects");
  await db.transaction(async (tx) => {
    await tx
      .delete(gitUserMapping)
      .where(
        and(
          eq(gitUserMapping.connectionId, connectionId),
          sql`(lower(${gitUserMapping.providerLogin}) = lower(${providerLogin}) or ${gitUserMapping.userId} = ${input.userId})`,
        ),
      );
    await tx.insert(gitUserMapping).values({ connectionId, providerLogin, userId: input.userId });
  });
  return listGitUserMappings(teamId, connectionId);
}

export async function deleteGitUserMapping(
  teamId: number,
  connectionId: number,
  providerLogin: string,
): Promise<void> {
  await teamConnection(teamId, connectionId);
  const removed = await db
    .delete(gitUserMapping)
    .where(
      and(
        eq(gitUserMapping.connectionId, connectionId),
        sql`lower(${gitUserMapping.providerLogin}) = lower(${providerLogin})`,
      ),
    )
    .returning({ id: gitUserMapping.id });
  if (removed.length === 0) throw new HttpError(404, 'User mapping not found');
}

// The logins that may be assigned in the connection's GitHub repositories, with what
// each is mapped to, and the members to choose from. A mapped login is listed even
// when no repository names it any more, so it can be removed.
export async function suggestGitUserMappings(
  teamId: number,
  connectionId: number,
): Promise<{ logins: GitUserMappingSuggestion[]; members: GitUserMappingMember[] }> {
  const connection = await teamConnection(teamId, connectionId);
  const [members, mappings] = await Promise.all([
    teamMembers(teamId),
    listGitUserMappings(teamId, connectionId),
  ]);
  const mapped = new Map(mappings.map((row) => [row.providerLogin.toLowerCase(), row.userId]));
  const logins = new Map(
    mappings.map((row) => [row.providerLogin.toLowerCase(), row.providerLogin]),
  );
  const suggested = new Map<string, string>();
  if (connection.provider === 'github') {
    const input: ProviderConnectionInput = {
      provider: connection.provider as GitProvider,
      baseUrl: connection.baseUrl,
      token: decryptSecret(connection),
    };
    const repositories = await db
      .selectDistinct({
        externalId: gitManagedRepository.externalId,
        fullName: gitManagedRepository.fullName,
        webUrl: gitManagedRepository.webUrl,
      })
      .from(gitManagedRepository)
      .where(eq(gitManagedRepository.connectionId, connectionId))
      .orderBy(asc(gitManagedRepository.fullName));
    const found: string[] = [];
    for (const repository of repositories) {
      if (found.length >= SUGGESTION_LIMIT) break;
      const assignees = await listGithubAssignees(input, { ...repository, private: false });
      for (const login of assignees) {
        if (
          found.length < SUGGESTION_LIMIT &&
          !found.some((l) => l.toLowerCase() === login.toLowerCase())
        )
          found.push(login);
      }
    }
    const byEmail = new Map(members.map((member) => [member.email.toLowerCase(), member.userId]));
    const taken = new Set(mapped.values());
    for (const login of found)
      if (!logins.has(login.toLowerCase())) logins.set(login.toLowerCase(), login);
    const unmapped = found.filter((login) => !mapped.has(login.toLowerCase()));
    for (let start = 0; start < unmapped.length; start += EMAIL_LOOKUPS_AT_ONCE) {
      const batch = unmapped.slice(start, start + EMAIL_LOOKUPS_AT_ONCE);
      const emails = await Promise.all(batch.map((login) => getGithubUserEmail(input, login)));
      batch.forEach((login, index) => {
        const userId = emails[index] ? byEmail.get(emails[index]!.toLowerCase()) : undefined;
        if (userId && !taken.has(userId)) suggested.set(login.toLowerCase(), userId);
      });
    }
  }
  return {
    logins: [...logins.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, providerLogin]) => ({
        providerLogin,
        userId: mapped.get(key) ?? null,
        suggestedUserId: suggested.get(key) ?? null,
      })),
    members: members.map(({ userId, name, username }) => ({ userId, name, username })),
  };
}

// The members the logins of a connection are mapped to, in the order of the logins.
export async function mappedUserIds(connectionId: number, logins: string[]): Promise<string[]> {
  if (logins.length === 0) return [];
  const lowered = logins.map((login) => login.toLowerCase());
  const rows = await db
    .select({
      login: sql<string>`lower(${gitUserMapping.providerLogin})`,
      userId: gitUserMapping.userId,
    })
    .from(gitUserMapping)
    .where(
      and(
        eq(gitUserMapping.connectionId, connectionId),
        inArray(sql`lower(${gitUserMapping.providerLogin})`, lowered),
      ),
    );
  const byLogin = new Map(rows.map((row) => [row.login, row.userId]));
  return lowered.flatMap((login) => {
    const userId = byLogin.get(login);
    return userId ? [userId] : [];
  });
}

export async function mappedLogins(connectionId: number): Promise<string[]> {
  const rows = await db
    .select({ login: gitUserMapping.providerLogin })
    .from(gitUserMapping)
    .where(eq(gitUserMapping.connectionId, connectionId));
  return rows.map((row) => row.login);
}

export async function mappedLogin(connectionId: number, userId: string): Promise<string | null> {
  const [row] = await db
    .select({ login: gitUserMapping.providerLogin })
    .from(gitUserMapping)
    .where(and(eq(gitUserMapping.connectionId, connectionId), eq(gitUserMapping.userId, userId)))
    .limit(1);
  return row?.login ?? null;
}
