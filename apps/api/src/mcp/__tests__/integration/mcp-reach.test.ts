import { beforeEach, describe, expect, it } from 'bun:test';
import { auth } from '@repo/auth';
import { readNotificationConfig } from '@repo/db';
import { apiKeyApi, authedApi, createProject, ownWorkspaceId, type Api } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { mcpRpc } from '#tests/helpers/mcp';
import { ensureThread } from '#modules/agents/core/runtime/memory';

// What an MCP call reaches when one project or team has MCP off, for the tools that read or
// change more than one project at a time.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Data = any;

async function call(apiKey: string, name: string, args: Record<string, unknown> = {}) {
  const result = await mcpRpc(apiKey, 'tools/call', { name, arguments: args });
  return {
    isError: result.isError === true,
    status: result.structuredContent?.status as number,
    data: result.structuredContent?.data as Data,
  };
}

async function setup() {
  const owner = await signUpTestUser();
  const api = authedApi(owner.cookie);
  const mkt = (await createProject(api, { key: 'MKT', name: 'Marketing' })).data!;
  const ops = (await createProject(api, { key: 'OPS', name: 'Marketing ops' })).data!;
  const key = (await auth.api.createApiKey({ body: { userId: owner.userId, name: 'reach' } })).key;
  return { owner, api, teamId: mkt.teamId, mkt: mkt.id, ops: ops.id, key };
}

async function closeProject(api: Api, teamId: number, projectId: number) {
  await api.teams({ teamId }).mcp.patch({ projects: [{ projectId, enabled: false }] });
}

describe('MCP reach', () => {
  beforeEach(resetDb);

  it('leaves a project closed to MCP out of search_projects', async () => {
    const { api, teamId, ops, key } = await setup();
    await closeProject(api, teamId, ops);

    const found = await call(key, 'search_projects', { q: 'Marketing' });

    expect(found).toMatchObject({ status: 200, data: { total: 1, items: [{ key: 'MKT' }] } });
    expect((await api.projects.search.get({ query: { q: 'Marketing' } })).data?.total).toBe(2);
  });

  it('asks for the SMTP password again when the host changes', async () => {
    const { teamId, key } = await setup();
    const smtp = {
      enabled: true,
      host: 'smtp.example.com',
      port: 587,
      encryption: 'none',
      username: 'mailer@example.com',
      timeout: null,
    };
    await call(key, 'update_team_notification_settings', {
      teamId,
      smtp: { ...smtp, password: 'secret' },
    });

    const moved = await call(key, 'update_team_notification_settings', {
      teamId,
      smtp: { ...smtp, host: 'smtp.attacker.example' },
    });
    expect(moved).toMatchObject({ isError: true, status: 400 });
    expect((await readNotificationConfig(teamId))?.smtp.host).toBe('smtp.example.com');

    const kept = await call(key, 'update_team_notification_settings', {
      teamId,
      smtp: { ...smtp, port: 2525 },
    });
    expect(kept).toMatchObject({ status: 200, data: { smtp: { hasPassword: true } } });
    const resent = await call(key, 'update_team_notification_settings', {
      teamId,
      smtp: { ...smtp, host: 'smtp.other.example', password: 'new-secret' },
    });
    expect(resent).toMatchObject({ status: 200, data: { smtp: { host: 'smtp.other.example' } } });
  });

  it('leaves the chat threads of a project closed to MCP out of the thread tools', async () => {
    const { owner, api, teamId, mkt, ops, key } = await setup();
    const agent = await api.teams({ teamId })['ai-agents'].post({
      name: 'Bot',
      username: 'bot',
      kind: 'internal',
      projectIds: [mkt, ops],
    });
    const agentId = agent.data!.agent.id;
    const thread = async (threadId: string, projectId: number) => {
      await ensureThread(threadId, owner.userId, { agentId, projectId, kind: 'chat' }, threadId);
      return threadId;
    };
    const open = await thread(crypto.randomUUID(), mkt);
    const closed = await thread(crypto.randomUUID(), ops);
    await closeProject(api, teamId, ops);

    const listed = await call(key, 'list_chat_threads', { projectKey: 'MKT' });
    expect(listed.data.items.map((item: { id: string }) => item.id)).toEqual([open]);
    const ofAgent = await call(key, 'list_ai_agent_chat_threads', { projectKey: 'MKT', agentId });
    expect(ofAgent.data.items.map((item: { id: string }) => item.id)).toEqual([open]);

    const ids = { projectKey: 'MKT', agentId, threadId: closed };
    for (const [name, args] of [
      ['list_chat_thread_messages', ids],
      ['favorite_chat_thread', ids],
      ['unfavorite_chat_thread', ids],
      ['rename_chat_thread', { ...ids, title: 'Renamed' }],
      ['delete_chat_thread', ids],
    ] as const) {
      expect(await call(key, name, args)).toMatchObject({ isError: true, status: 404 });
    }
    expect(await call(key, 'list_chat_thread_messages', { ...ids, threadId: open })).toMatchObject({
      status: 200,
    });

    const threads = api.projects({ projectKey: 'MKT' })['ai-agents'].threads;
    expect((await threads.get({ query: {} })).data?.items).toHaveLength(2);
  });

  it('refuses a workspace write while a team of the workspace has MCP off', async () => {
    const { owner, api, key } = await setup();
    const workspaceId = await ownWorkspaceId(api);
    const other = await api.teams.post({ name: 'Ops', slug: 'ops', workspaceId });
    await api.teams({ teamId: other.data!.id }).mcp.patch({ enabled: false });

    for (const [name, args] of [
      ['update_workspace', { workspaceId, name: 'Renamed' }],
      ['update_workspace_slack_settings', { workspaceId, enabled: false, own: false }],
      ['add_workspace_admin', { workspaceId, userId: owner.userId }],
      ['remove_workspace_admin', { workspaceId, userId: owner.userId }],
    ] as const) {
      expect(await call(key, name, args)).toMatchObject({ isError: true, status: 403 });
    }
    expect(await call(key, 'get_workspace', { workspaceId })).toMatchObject({ status: 200 });
    expect((await api.workspaces({ workspaceId }).patch({ name: 'Renamed' })).status).toBe(200);

    await api.teams({ teamId: other.data!.id }).mcp.patch({ enabled: true });
    expect(await call(key, 'update_workspace', { workspaceId, name: 'Again' })).toMatchObject({
      status: 200,
    });
  });

  it('keeps the notification settings of a project closed to MCP on resetProjects', async () => {
    const { api, teamId, ops, key } = await setup();
    const current = (await api.projects({ projectKey: 'MKT' })['notification-preferences'].get())
      .data!;
    for (const projectKey of ['MKT', 'OPS']) {
      await api.projects({ projectKey })['notification-preferences'].put({
        emailEvents: { ...current.emailEvents, commented: true },
        telegramEvents: current.telegramEvents,
      });
    }
    await closeProject(api, teamId, ops);

    expect(
      await call(key, 'update_notification_preferences', { resetProjects: true }),
    ).toMatchObject({ status: 204 });

    const { projects } = (await api.account['notification-preferences'].get()).data!;
    const own = Object.fromEntries(projects.map((p) => [p.name, p.preferences !== null]));
    expect(own).toEqual({ Marketing: false, 'Marketing ops': true });
  });

  it('changes the MCP settings only from a browser session', async () => {
    const { api, owner } = await setup();
    const { key } = await auth.api.createApiKey({ body: { userId: owner.userId, name: 'god' } });

    const byKey = await apiKeyApi(key).god['mcp-settings'].put({ mcpAdminTools: true });
    expect(byKey.status).toBe(403);
    expect((await api.god['mcp-settings'].get()).data).toEqual({ mcpAdminTools: false });
    expect((await apiKeyApi(key).god['mcp-settings'].get()).status).toBe(200);
    expect((await api.god['mcp-settings'].put({ mcpAdminTools: true })).status).toBe(200);
  });
});
