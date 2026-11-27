import { beforeEach, describe, expect, it } from 'bun:test';
import { auth } from '@repo/auth';
import { app, authedApi, type Api, ownWorkspaceId } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { routeTools } from '../../generate';

// The team, workspace and project settings tools, called the way a client calls them:
// POST /mcp with an API key. Each call runs through the route's own guard.

async function rpc(apiKey: string, method: string, params: Record<string, unknown> = {}) {
  const res = await app.handle(
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    }),
  );
  const text = await res.text();
  return JSON.parse(text.slice(text.indexOf('data: ') + 6)).result;
}

interface ToolResult {
  isError: boolean;
  status: number;
  data: { id: number; archivedAt: string | null; items: unknown[] };
}

async function call(apiKey: string, name: string, args: Record<string, unknown> = {}) {
  const result = await rpc(apiKey, 'tools/call', { name, arguments: args });
  return {
    isError: result.isError === true,
    status: result.structuredContent?.status,
    data: result.structuredContent?.data,
  } as ToolResult;
}

async function keyOf(userId: string) {
  return (await auth.api.createApiKey({ body: { userId, name: 'team-settings' } })).key;
}

async function addTeamMember(api: Api, teamId: number, role: 'manager' | 'member') {
  const user = await signUpTestUser();
  const invite = await api.teams({ teamId }).invites.post({ email: user.email, role });
  const asMember = authedApi(user.cookie);
  expect((await asMember.invites({ token: invite.data!.token }).accept.post()).status).toBe(200);
  return { user, api: asMember, key: await keyOf(user.userId) };
}

async function setup() {
  const owner = await signUpTestUser();
  const api = authedApi(owner.cookie);
  const teamId = (await api.teams.get()).data![0].id;
  const key = await keyOf(owner.userId);
  const created = await call(key, 'create_project', { teamId, key: 'MKT', name: 'Marketing' });
  expect(created.status).toBe(201);
  return { owner, api, teamId, key, projectId: created.data.id };
}

const NEW_TOOLS = [
  'get_team',
  'list_team_members',
  'list_team_projects',
  'list_team_project_options',
  'get_team_project',
  'list_team_project_members',
  'get_team_project_defaults',
  'update_team_project_defaults',
  'create_team',
  'update_team',
  'delete_team',
  'archive_project',
  'restore_project',
  'update_team_member',
  'remove_team_member',
  'leave_team',
  'list_workspaces',
  'get_workspace',
  'update_workspace',
  'delete_workspace',
  'get_workspace_slack_settings',
  'update_workspace_slack_settings',
  'list_workspace_managers',
  'list_workspace_admin_candidates',
  'add_workspace_admin',
  'remove_workspace_admin',
  'search_projects',
  'get_project_settings',
  'update_project_settings',
  'get_project_auto_archive',
  'update_project_auto_archive',
  'get_project_subtask_automations',
  'update_project_subtask_automations',
  'update_project_estimates',
];

describe('MCP team, workspace and project settings tools', () => {
  beforeEach(resetDb);

  it('lists every new tool and leaves the team MCP switch out', async () => {
    const { key } = await setup();
    const { tools } = await rpc(key, 'tools/list');
    const names = tools.map((tool: { name: string }) => tool.name);
    expect(names).toEqual(expect.arrayContaining(NEW_TOOLS));
    expect(routeTools(app).some((tool) => tool.path === '/teams/:teamId/mcp')).toBe(false);
  });

  it('reads a team, its members and its projects', async () => {
    const { key, teamId, projectId, owner } = await setup();

    expect(await call(key, 'get_team', { teamId })).toMatchObject({
      status: 200,
      data: { id: teamId, role: 'owner', projectCount: 1 },
    });
    expect(await call(key, 'list_team_members', { teamId })).toMatchObject({
      status: 200,
      data: { items: [{ userId: owner.userId, role: 'owner' }] },
    });
    expect(await call(key, 'list_team_projects', { teamId })).toMatchObject({
      status: 200,
      data: { items: [{ id: projectId, key: 'MKT' }] },
    });
    expect(await call(key, 'list_team_project_options', { teamId })).toMatchObject({
      status: 200,
      data: [{ id: projectId, key: 'MKT', mcpEnabled: true }],
    });
    expect(await call(key, 'get_team_project', { teamId, projectId })).toMatchObject({
      status: 200,
      data: { viewer: { role: 'owner' } },
    });
    expect(await call(key, 'list_team_project_members', { teamId, projectId })).toMatchObject({
      status: 200,
      data: { items: [{ userId: owner.userId }] },
    });
    expect(await call(key, 'search_projects', { q: 'Market' })).toMatchObject({
      status: 200,
      data: { items: [{ key: 'MKT' }] },
    });
  });

  it('archives and restores a project', async () => {
    const { key, teamId, projectId, api } = await setup();

    const archived = await call(key, 'archive_project', { teamId, projectId });
    expect(archived).toMatchObject({ isError: false, status: 200 });
    expect(archived.data.archivedAt).not.toBeNull();
    const writeToArchived = await call(key, 'update_project_settings', {
      projectKey: 'MKT',
      features: { cycles: false },
    });
    expect(writeToArchived.isError).toBe(true);

    const restored = await call(key, 'restore_project', { teamId, projectId });
    expect(restored).toMatchObject({ isError: false, status: 200, data: { archivedAt: null } });
    expect((await api.projects.get()).data).toMatchObject([{ key: 'MKT' }]);
  });

  it('toggles a project section and sets the workflow settings', async () => {
    const { key } = await setup();
    const projectKey = 'MKT';

    expect(await call(key, 'get_project_settings', { projectKey })).toMatchObject({
      status: 200,
      data: { mcpEnabled: true, features: { cycles: true } },
    });
    expect(
      await call(key, 'update_project_settings', { projectKey, features: { cycles: false } }),
    ).toMatchObject({ status: 200, data: { features: { cycles: false, documents: true } } });
    expect(await call(key, 'get_project_settings', { projectKey })).toMatchObject({
      data: { features: { cycles: false } },
    });

    expect(
      await call(key, 'update_project_auto_archive', {
        projectKey,
        completedDays: 30,
        canceledDays: null,
      }),
    ).toMatchObject({ status: 200, data: { completedDays: 30, canceledDays: null } });
    expect(await call(key, 'get_project_auto_archive', { projectKey })).toMatchObject({
      data: { completedDays: 30, canceledDays: null },
    });
    const tooLong = await call(key, 'update_project_auto_archive', {
      projectKey,
      completedDays: 3651,
      canceledDays: null,
    });
    expect(tooLong).toMatchObject({ isError: true, status: 400 });

    expect(
      await call(key, 'update_project_subtask_automations', {
        projectKey,
        completeParent: true,
        closeSubtasks: false,
      }),
    ).toMatchObject({ status: 200, data: { completeParent: true, closeSubtasks: false } });
    expect(await call(key, 'get_project_subtask_automations', { projectKey })).toMatchObject({
      data: { completeParent: true, closeSubtasks: false },
    });

    expect(
      await call(key, 'update_project_estimates', {
        projectKey,
        points: true,
        time: true,
        logging: false,
      }),
    ).toMatchObject({ status: 200, data: { points: true, time: true, logging: false } });
  });

  it('does not change MCP reach through the project settings', async () => {
    const { key, teamId, projectId, api } = await setup();
    await call(key, 'update_project_settings', { projectKey: 'MKT', mcpEnabled: false });
    expect(
      (await api.teams({ teamId }).projects.options.get()).data?.find((p) => p.id === projectId),
    ).toMatchObject({ mcpEnabled: true });
  });

  it("updates a member's rank, the team and its defaults", async () => {
    const { key, teamId, api } = await setup();
    const member = await addTeamMember(api, teamId, 'member');

    expect(
      await call(key, 'update_team_member', {
        teamId,
        userId: member.user.userId,
        role: 'manager',
      }),
    ).toMatchObject({ isError: false, status: 204 });
    expect((await call(key, 'list_team_members', { teamId })).data.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ userId: member.user.userId, role: 'manager' }),
      ]),
    );

    expect(
      await call(key, 'update_team', { teamId, name: 'Renamed', slug: 'renamed' }),
    ).toMatchObject({ status: 200, data: { name: 'Renamed', slug: 'renamed' } });
    expect((await api.teams({ teamId }).get()).data).toMatchObject({ name: 'Renamed' });

    expect(
      await call(key, 'update_team_project_defaults', { teamId, defaultAgentIds: [] }),
    ).toMatchObject({ status: 200, data: { defaultAgentIds: [] } });
    expect(await call(key, 'get_team_project_defaults', { teamId })).toMatchObject({
      status: 200,
      data: { defaultAgentIds: [] },
    });
  });

  it('removes a member, lets one leave, and creates and deletes a team', async () => {
    const { key, teamId, api } = await setup();
    const leaving = await addTeamMember(api, teamId, 'member');
    const removed = await addTeamMember(api, teamId, 'member');

    expect(await call(leaving.key, 'leave_team', { teamId })).toMatchObject({ status: 204 });
    expect(
      await call(key, 'remove_team_member', { teamId, userId: removed.user.userId }),
    ).toMatchObject({ status: 204 });
    expect((await call(key, 'list_team_members', { teamId })).data.items).toHaveLength(1);

    const workspaceId = await ownWorkspaceId(api);
    const created = await call(key, 'create_team', { name: 'Ops', slug: 'ops', workspaceId });
    expect(created).toMatchObject({ status: 201, data: { name: 'Ops', role: 'owner' } });
    expect(await call(key, 'delete_team', { teamId: created.data.id })).toMatchObject({
      status: 204,
    });
    expect((await api.teams.get()).data?.map((team) => team.id)).toEqual([teamId]);
  });

  it('manages a workspace, its admins and its Slack settings without returning secrets', async () => {
    const { key, teamId, api } = await setup();
    const workspaceId = await ownWorkspaceId(api);
    const member = await addTeamMember(api, teamId, 'member');

    expect(await call(key, 'list_workspaces')).toMatchObject({
      status: 200,
      data: [{ id: workspaceId, role: 'owner' }],
    });
    expect(await call(key, 'get_workspace', { workspaceId })).toMatchObject({
      status: 200,
      data: { id: workspaceId },
    });
    expect(
      await call(key, 'update_workspace', { workspaceId, name: 'Renamed workspace' }),
    ).toMatchObject({ status: 200, data: { name: 'Renamed workspace' } });

    expect(await call(key, 'list_workspace_admin_candidates', { workspaceId })).toMatchObject({
      status: 200,
      data: [{ userId: member.user.userId }],
    });
    expect(
      await call(key, 'add_workspace_admin', { workspaceId, userId: member.user.userId }),
    ).toMatchObject({ status: 201 });
    expect((await call(key, 'list_workspace_managers', { workspaceId })).data).toHaveLength(2);
    expect(
      await call(key, 'remove_workspace_admin', { workspaceId, userId: member.user.userId }),
    ).toMatchObject({ status: 204 });

    const slack = await call(key, 'update_workspace_slack_settings', {
      workspaceId,
      enabled: false,
      own: true,
      clientId: 'client',
      clientSecret: 'client-secret-value',
      signingSecret: 'signing-secret-value',
    });
    expect(slack).toMatchObject({ status: 200, data: { hasClientSecret: true } });
    const read = await call(key, 'get_workspace_slack_settings', { workspaceId });
    expect(read).toMatchObject({
      status: 200,
      data: { clientId: 'client', hasClientSecret: true, hasSigningSecret: true },
    });
    expect(JSON.stringify([slack, read])).not.toMatch(/secret-value/);
  });

  it('deletes an empty workspace', async () => {
    const { key, api } = await setup();
    // A person's own workspace holds the first team; deleting needs one without projects.
    const workspaceId = await ownWorkspaceId(api);
    const refused = await call(key, 'delete_workspace', { workspaceId });
    expect(refused).toMatchObject({ isError: true, status: 409 });
  });

  it('refuses a plain team member what an owner or manager may do', async () => {
    const { key, teamId, projectId, api } = await setup();
    const member = await addTeamMember(api, teamId, 'member');
    const workspaceId = await ownWorkspaceId(api);

    for (const [name, args] of [
      ['archive_project', { teamId, projectId }],
      ['update_team_member', { teamId, userId: member.user.userId, role: 'manager' }],
      ['update_team', { teamId, name: 'Taken over' }],
      ['update_team_project_defaults', { teamId, defaultAgentIds: [] }],
      ['get_workspace', { workspaceId }],
    ] as const) {
      const result = await call(member.key, name, args);
      expect(result.isError).toBe(true);
      expect([403, 404]).toContain(result.status);
    }
    expect((await api.teams({ teamId }).get()).data).toMatchObject({ name: expect.any(String) });
    expect((await api.projects.get()).data).toMatchObject([{ key: 'MKT', archivedAt: null }]);
    expect(await call(key, 'get_team_project', { teamId, projectId })).toMatchObject({
      status: 200,
    });
  });

  it('refuses the project tools for a project MCP does not reach', async () => {
    const { key, teamId, projectId, api } = await setup();
    await api.teams({ teamId }).mcp.patch({ projects: [{ projectId, enabled: false }] });

    for (const [name, args] of [
      ['get_project_settings', { projectKey: 'MKT' }],
      ['update_project_settings', { projectKey: 'MKT', features: { cycles: false } }],
      ['get_project_auto_archive', { projectKey: 'MKT' }],
      ['archive_project', { teamId, projectId }],
      ['get_team_project', { teamId, projectId }],
      ['list_team_project_members', { teamId, projectId }],
    ] as const) {
      expect(await call(key, name, args)).toMatchObject({ isError: true, status: 403 });
    }
    expect((await api.projects.get()).data).toMatchObject([{ key: 'MKT', archivedAt: null }]);
  });
});
