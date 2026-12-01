import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { auth } from '@repo/auth';
import { authedApi, type Api, createProject } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { mcpRpc } from '#tests/helpers/mcp';

// User mappings of a team's GitHub account, against a GitHub served on localhost. The
// SSRF guard refuses http and loopback hosts under NODE_ENV=test, so each case runs
// as development.

function fakeGithub() {
  const emails = new Map<string, string>();
  const userLookups: string[] = [];
  const assignees = ['alice', 'bob', 'carol'];
  const server = Bun.serve({
    port: 0,
    fetch(req) {
      const path = new URL(req.url).pathname.replace(/^\/api\/v3/, '');
      if (path === '/user') return Response.json({ login: 'octo' });
      if (path === '/repositories/1')
        return Response.json({
          id: 1,
          full_name: 'acme/site',
          html_url: 'https://github.example/acme/site',
          permissions: { admin: true },
        });
      if (path === '/repos/acme/site/hooks' && req.method === 'POST')
        return Response.json({ id: 1 }, { status: 201 });
      if (path === '/repos/acme/site/assignees')
        return Response.json(assignees.map((login) => ({ login })));
      const user = path.match(/^\/users\/([^/]+)$/);
      if (user) {
        userLookups.push(user[1]!);
        return Response.json({ login: user[1], email: emails.get(user[1]!) ?? null });
      }
      return Response.json([]);
    },
  });
  return {
    baseUrl: `http://127.0.0.1:${server.port}`,
    emails,
    userLookups,
    stop: () => server.stop(true),
  };
}

interface Setup {
  asOwner: Api;
  ownerId: string;
  teamId: number;
  connectionId: number;
}

async function setup(fake: ReturnType<typeof fakeGithub>): Promise<Setup> {
  const owner = await signUpTestUser({ name: 'Owner' });
  const asOwner = authedApi(owner.cookie);
  const created = await createProject(asOwner, { key: 'MKT', name: 'Marketing' });
  const teamId = created.data!.teamId;
  const connection = await asOwner
    .teams({ teamId })
    .settings.git.connections.post({ provider: 'github', baseUrl: fake.baseUrl, token: 't' });
  await asOwner
    .projects({ projectKey: 'MKT' })
    .settings.git.connections({ connectionId: connection.data!.id })
    .repositories.post({ externalIds: ['1'] });
  return { asOwner, ownerId: owner.userId, teamId, connectionId: connection.data!.id };
}

async function addMember(s: Setup) {
  const member = await signUpTestUser({ name: 'Member' });
  const invite = await s.asOwner
    .projects({ projectKey: 'MKT' })
    .invites.post({ email: member.email, role: 'member' });
  const api = authedApi(member.cookie);
  await api.invites({ token: invite.data!.token }).accept.post();
  return { ...member, api };
}

function mappings(api: Api, s: Setup, connectionId = s.connectionId) {
  return api.teams({ teamId: s.teamId }).settings.git.connections({ connectionId })[
    'user-mappings'
  ];
}

async function call(apiKey: string, name: string, args: Record<string, unknown>) {
  const result = await mcpRpc(apiKey, 'tools/call', { name, arguments: args });
  return {
    isError: result.isError === true,
    status: result.structuredContent?.status as number,
    data: result.structuredContent?.data as unknown,
  };
}

describe('Git user mappings', () => {
  const environment = { ...process.env };
  let fake: ReturnType<typeof fakeGithub>;

  beforeEach(async () => {
    await resetDb();
    process.env.NODE_ENV = 'development';
    fake = fakeGithub();
  });

  afterEach(() => {
    fake.stop();
    process.env.NODE_ENV = environment.NODE_ENV;
  });

  it('sets, lists, replaces and removes mappings', async () => {
    const s = await setup(fake);
    const member = await addMember(s);
    const routes = mappings(s.asOwner, s);

    expect((await routes.put({ providerLogin: 'Alice', userId: member.userId })).data).toEqual([
      { providerLogin: 'Alice', userId: member.userId, name: 'Member' },
    ]);
    await routes.put({ providerLogin: 'bob', userId: s.ownerId });
    // The same login in another case and the same member each replace their mapping.
    await routes.put({ providerLogin: 'alice', userId: s.ownerId });
    expect((await routes.get()).data).toEqual([
      { providerLogin: 'alice', userId: s.ownerId, name: 'Owner' },
    ]);

    expect((await routes({ providerLogin: 'ALICE' }).delete()).status).toBe(204);
    expect((await routes.get()).data).toEqual([]);
    expect((await routes({ providerLogin: 'alice' }).delete()).status).toBe(404);
  });

  it('refuses a user outside the team projects, a bad login and another team connection', async () => {
    const s = await setup(fake);
    const outsider = await signUpTestUser({ name: 'Outsider' });
    const routes = mappings(s.asOwner, s);

    expect((await routes.put({ providerLogin: 'alice', userId: outsider.userId })).status).toBe(
      400,
    );
    expect((await routes.put({ providerLogin: 'a/b', userId: s.ownerId })).status).toBe(400);
    expect((await routes.put({ providerLogin: '', userId: s.ownerId })).status).toBe(400);
    expect((await routes.put({ providerLogin: 'x'.repeat(101), userId: s.ownerId })).status).toBe(
      400,
    );
    expect((await routes.put({ providerLogin: 'x'.repeat(100), userId: s.ownerId })).status).toBe(
      200,
    );
    expect((await mappings(s.asOwner, s, s.connectionId + 1000).get()).status).toBe(404);
  });

  it('lets only a team owner or manager reach the mappings', async () => {
    const s = await setup(fake);
    const member = await addMember(s);
    const routes = mappings(member.api, s);

    expect((await routes.get()).status).toBe(403);
    expect((await routes.put({ providerLogin: 'alice', userId: member.userId })).status).toBe(403);
    expect((await routes({ providerLogin: 'alice' }).delete()).status).toBe(403);
    expect((await routes.suggestions.get()).status).toBe(403);
  });

  it('suggests the member whose email is the public email of an unmapped login', async () => {
    const s = await setup(fake);
    const member = await addMember(s);
    fake.emails.set('alice', member.email.toUpperCase());
    fake.emails.set('bob', 'nobody@example.com');
    await mappings(s.asOwner, s).put({ providerLogin: 'carol', userId: s.ownerId });

    const res = await mappings(s.asOwner, s).suggestions.get();

    expect(res.data).toEqual({
      logins: [
        { providerLogin: 'alice', userId: null, suggestedUserId: member.userId },
        { providerLogin: 'bob', userId: null, suggestedUserId: null },
        { providerLogin: 'carol', userId: s.ownerId, suggestedUserId: null },
      ],
      members: expect.arrayContaining([
        expect.objectContaining({ userId: member.userId, name: 'Member' }),
        expect.objectContaining({ userId: s.ownerId, name: 'Owner' }),
      ]),
    });
    expect(fake.userLookups.sort()).toEqual(['alice', 'bob']);
  });

  it('serves the mappings as MCP tools while the team allows MCP', async () => {
    const s = await setup(fake);
    const key = (await auth.api.createApiKey({ body: { userId: s.ownerId, name: 'git-users' } }))
      .key;
    const target = { teamId: s.teamId, connectionId: s.connectionId };

    expect(
      await call(key, 'set_git_user_mapping', {
        ...target,
        providerLogin: 'alice',
        userId: s.ownerId,
      }),
    ).toMatchObject({ status: 200, data: [{ providerLogin: 'alice', userId: s.ownerId }] });
    expect(await call(key, 'list_git_user_mappings', target)).toMatchObject({
      status: 200,
      data: [{ providerLogin: 'alice' }],
    });
    expect(
      await call(key, 'delete_git_user_mapping', { ...target, providerLogin: 'alice' }),
    ).toMatchObject({ status: 204 });

    await s.asOwner.teams({ teamId: s.teamId }).mcp.patch({ enabled: false });
    const closed = await call(key, 'list_git_user_mappings', target);
    expect(closed.isError).toBe(true);
    expect(closed.status).toBe(403);
    expect(
      await call(key, 'set_git_user_mapping', {
        ...target,
        providerLogin: 'bob',
        userId: s.ownerId,
      }),
    ).toMatchObject({ isError: true, status: 403 });
    expect((await mappings(s.asOwner, s).get()).data).toEqual([]);
  });
});
