import { beforeEach, describe, expect, it } from 'bun:test';
import { SpanType } from '@mastra/core/observability';
import { auth } from '@repo/auth';
import { authedApi, createProject, ownWorkspaceId, type Api } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { mcpRpc, untaggedRoutes } from '#tests/helpers/mcp';
import { createRole } from '#tests/helpers/roles';
import { getStore } from '#modules/agents/core/runtime/store';

// The agent, run, price, credential and configured tool tools, called the way a client calls
// them: POST /mcp with an API key. Each call runs through the route's own guard.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Data = any;

async function call(apiKey: string, name: string, args: Record<string, unknown> = {}) {
  const result = await mcpRpc(apiKey, 'tools/call', { name, arguments: args });
  return {
    isError: result.isError === true,
    status: result.structuredContent?.status as number,
    data: result.structuredContent?.data as Data,
    text: JSON.stringify(result),
  };
}

async function keyOf(userId: string) {
  return (await auth.api.createApiKey({ body: { userId, name: 'agent-tools' } })).key;
}

async function setup() {
  const owner = await signUpTestUser();
  const api = authedApi(owner.cookie);
  const mkt = (await createProject(api, { key: 'MKT', name: 'Marketing' })).data!;
  const ops = (await createProject(api, { key: 'OPS', name: 'Operations' })).data!;
  const teamId = mkt.teamId;
  const created = await api.teams({ teamId })['ai-agents'].post({
    name: 'Ext Bot',
    username: 'ext',
    kind: 'external',
    projectIds: [mkt.id, ops.id],
  });
  return {
    owner,
    api,
    teamId,
    mkt: mkt.id,
    ops: ops.id,
    agentId: created.data!.agent.id,
    key: await keyOf(owner.userId),
    workspaceId: await ownWorkspaceId(api),
  };
}

async function closeProject(api: Api, teamId: number, projectId: number) {
  await api.teams({ teamId }).mcp.patch({ projects: [{ projectId, enabled: false }] });
}

let nextSpan = 0;

// A run's trace as the exporter writes it: a root span carrying what the run belongs to and
// one model call with its token counts.
async function seedTrace(traceId: string, metadata: Record<string, unknown>) {
  await getStore().init();
  const store = (await getStore().getStore('observability'))!;
  const root = `mcp-span-${++nextSpan}`;
  const startedAt = new Date(Date.now() - 60 * 60 * 1000);
  const endedAt = new Date(startedAt.getTime() + 1000);
  await store.createSpan({
    span: {
      traceId,
      spanId: root,
      name: 'agent run',
      spanType: SpanType.AGENT_RUN,
      isEvent: false,
      startedAt,
      endedAt,
      metadata,
    },
  });
  await store.createSpan({
    span: {
      traceId,
      spanId: `mcp-span-${++nextSpan}`,
      parentSpanId: root,
      name: 'inference: 0',
      spanType: SpanType.MODEL_INFERENCE,
      isEvent: false,
      startedAt,
      endedAt,
      attributes: {
        provider: 'openai',
        model: 'gpt-5-mini',
        usage: { inputTokens: 100, outputTokens: 0 },
      },
    },
  });
}

const NEW_TOOLS = [
  'list_ai_agent_runs',
  'list_ai_agent_traces',
  'get_ai_agent_trace',
  'get_team_agent_analytics',
  'get_workspace_agent_analytics',
  'list_project_agents',
  'list_chat_threads',
  'list_ai_agent_chat_threads',
  'favorite_chat_thread',
  'unfavorite_chat_thread',
  'list_chat_thread_messages',
  'rename_chat_thread',
  'delete_chat_thread',
  'get_agent_run_transcript',
  'list_agent_run_queue',
  'list_project_agent_run_queue',
  'list_project_agent_run_initiators',
  'get_project_agent_runs_in_flight',
  'list_team_agent_run_queue',
  'list_team_agent_run_initiators',
  'list_team_agent_run_projects',
  'get_team_agent_runs_in_flight',
  'list_workspace_agent_run_queue',
  'list_workspace_agent_run_initiators',
  'list_workspace_agent_run_projects',
  'get_workspace_agent_runs_in_flight',
  'list_used_model_prices',
  'list_model_price_catalog',
  'list_integration_options',
  'create_integration_credential',
  'check_integration_credential',
  'check_integration_credential_change',
  'update_integration_credential',
  'delete_integration_credential',
  'create_configured_tool',
  'delete_configured_tool',
];

describe('MCP agent, run and integration tools', () => {
  beforeEach(resetDb);

  it('lists every new tool', async () => {
    const { key } = await setup();
    const { tools } = await mcpRpc(key, 'tools/list');
    expect(tools.map((tool: { name: string }) => tool.name)).toEqual(
      expect.arrayContaining(NEW_TOOLS),
    );
  });

  it('reads the runs, the queue and the transcript of an agent', async () => {
    const { key, teamId, agentId, mkt, workspaceId, owner } = await setup();
    const run = await call(key, 'run_ai_agent', { projectKey: 'MKT', agentId, prompt: 'Plan it' });
    expect(run.status).toBe(202);
    const runId = run.data.runId as number;

    expect(await call(key, 'list_project_agents', { projectKey: 'MKT' })).toMatchObject({
      status: 200,
      data: [{ id: agentId, kind: 'external' }],
    });
    expect(await call(key, 'list_ai_agent_runs', { teamId, agentId })).toMatchObject({
      status: 200,
      data: { items: [{ id: runId, prompt: 'Plan it' }] },
    });
    for (const [name, args] of [
      ['list_agent_run_queue', {}],
      ['list_project_agent_run_queue', { projectKey: 'MKT' }],
      ['list_team_agent_run_queue', { teamId }],
      ['list_workspace_agent_run_queue', { workspaceId }],
    ] as const) {
      expect(await call(key, name, args)).toMatchObject({
        status: 200,
        data: { items: [{ id: runId }], queued: 1 },
      });
    }
    for (const [name, args] of [
      ['list_project_agent_run_initiators', { projectKey: 'MKT' }],
      ['list_team_agent_run_initiators', { teamId }],
      ['list_workspace_agent_run_initiators', { workspaceId }],
    ] as const) {
      expect(await call(key, name, args)).toMatchObject({
        status: 200,
        data: [{ id: owner.userId }],
      });
    }
    for (const [name, args] of [
      ['list_team_agent_run_projects', { teamId }],
      ['list_workspace_agent_run_projects', { workspaceId }],
    ] as const) {
      expect(await call(key, name, args)).toMatchObject({
        status: 200,
        data: expect.arrayContaining([expect.objectContaining({ id: mkt })]),
      });
    }
    for (const [name, args] of [
      ['get_project_agent_runs_in_flight', { projectKey: 'MKT' }],
      ['get_team_agent_runs_in_flight', { teamId }],
      ['get_workspace_agent_runs_in_flight', { workspaceId }],
    ] as const) {
      expect(await call(key, name, args)).toMatchObject({ status: 200 });
    }
    const transcript = await call(key, 'get_agent_run_transcript', { runId });
    expect([200, 404]).toContain(transcript.status);
  });

  it('leaves out the runs, traces and figures of a project MCP does not reach', async () => {
    const { api, key, teamId, agentId, mkt, ops, workspaceId } = await setup();
    const opsRun = await api
      .projects({ projectKey: 'OPS' })
      ['ai-agents']({ agentId })
      .run.post({ prompt: 'Ops task' });
    const mktRun = await call(key, 'run_ai_agent', { projectKey: 'MKT', agentId, prompt: 'Mkt' });
    await seedTrace('trace-mkt', { agentId, teamId, projectId: mkt });
    await seedTrace('trace-ops', { agentId, teamId, projectId: ops });
    await closeProject(api, teamId, ops);

    const runs = await call(key, 'list_ai_agent_runs', { teamId, agentId });
    expect(runs.data.items.map((r: { id: number }) => r.id)).toEqual([mktRun.data.runId]);
    const web = await api.teams({ teamId })['ai-agents']({ agentId }).runs.get();
    expect(web.data!.items.map((r) => r.id)).toContain(opsRun.data!.runId);

    const traces = await call(key, 'list_ai_agent_traces', { teamId, agentId });
    expect(traces.data.items.map((t: { traceId: string }) => t.traceId)).toEqual(['trace-mkt']);
    expect(
      await call(key, 'get_ai_agent_trace', { teamId, agentId, traceId: 'trace-mkt' }),
    ).toMatchObject({ status: 200, data: { trace: { projectId: mkt } } });
    expect(
      await call(key, 'get_ai_agent_trace', { teamId, agentId, traceId: 'trace-ops' }),
    ).toMatchObject({ isError: true, status: 403 });

    const team = await call(key, 'get_team_agent_analytics', { teamId });
    expect(team.data.projects.map((p: { projectId: number }) => p.projectId)).toEqual([mkt]);
    expect(team.data.readableProjects).toEqual([{ projectId: mkt, name: 'Marketing' }]);
    const workspace = await call(key, 'get_workspace_agent_analytics', { workspaceId });
    expect(workspace.data.projects.map((p: { projectId: number }) => p.projectId)).toEqual([mkt]);
    const webTeam = await api.teams({ teamId })['agent-analytics'].get({ query: {} });
    expect(webTeam.data!.projects).toHaveLength(2);
  });

  it('keeps chat threads per caller', async () => {
    const { api, key, agentId } = await setup();
    const sent = await api
      .projects({ projectKey: 'MKT' })
      ['ai-agents']({ agentId })
      .chat.post({ prompt: 'Hello there' });
    const threadId = sent.data!.threadId;
    const ids = { projectKey: 'MKT', agentId, threadId };

    expect(await call(key, 'list_chat_threads', { projectKey: 'MKT' })).toMatchObject({
      status: 200,
      data: { items: [{ id: threadId }] },
    });
    expect(
      await call(key, 'list_ai_agent_chat_threads', { projectKey: 'MKT', agentId }),
    ).toMatchObject({ status: 200, data: { items: [{ id: threadId }] } });
    expect(await call(key, 'list_chat_thread_messages', ids)).toMatchObject({ status: 200 });
    expect(await call(key, 'favorite_chat_thread', ids)).toMatchObject({ status: 204 });
    expect(
      await call(key, 'list_chat_threads', { projectKey: 'MKT', favorites: true }),
    ).toMatchObject({ data: { items: [{ id: threadId }] } });
    expect(await call(key, 'unfavorite_chat_thread', ids)).toMatchObject({ status: 204 });
    expect(await call(key, 'rename_chat_thread', { ...ids, title: 'Renamed' })).toMatchObject({
      status: 204,
    });
    expect(await call(key, 'delete_chat_thread', ids)).toMatchObject({ status: 204 });
    expect(await call(key, 'list_chat_thread_messages', ids)).toMatchObject({
      isError: true,
      status: 404,
    });
  });

  it('reads the model prices but cannot change them', async () => {
    const { api, key, workspaceId } = await setup();
    const set = await api.workspaces({ workspaceId })['model-prices'].put({
      provider: 'openai',
      model: 'gpt-5-mini',
      input: 1,
      output: 2,
    });
    expect(await call(key, 'list_used_model_prices', { workspaceId })).toMatchObject({
      status: 200,
      data: [{ model: 'gpt-5-mini', own: { id: set.data!.id } }],
    });
    expect(
      await call(key, 'list_model_price_catalog', { workspaceId, search: 'gpt-5-mini' }),
    ).toMatchObject({ status: 200 });

    // Prices drive the spend an AI budget counts.
    expect(untaggedRoutes((route) => route.includes('model-prices')).sort()).toEqual([
      'DELETE /workspaces/:workspaceId/model-prices/:priceId',
      'PUT /workspaces/:workspaceId/model-prices',
    ]);
    const { tools } = await mcpRpc(key, 'tools/list');
    const names = tools.map((tool: { name: string }) => tool.name);
    expect(names).not.toContain('set_model_price');
    expect(names).not.toContain('delete_model_price');
  });

  it('writes a credential without ever returning its secret', async () => {
    const { key, teamId } = await setup();
    const secret = 'sk-mcp-secret-value-98765';
    const created = await call(key, 'create_integration_credential', {
      teamId,
      integrationKey: 'jina',
      label: 'Reader',
      credential: { apiKey: secret },
    });
    expect(created).toMatchObject({ status: 201, data: { integrationKey: 'jina' } });
    const credentialId = created.data.id as number;

    const checked = await call(key, 'check_integration_credential', {
      teamId,
      integrationKey: 'jina',
      credential: { apiKey: secret },
    });
    expect(checked).toMatchObject({ status: 200, data: { result: 'unknown' } });
    const changed = await call(key, 'check_integration_credential_change', {
      teamId,
      credentialId,
      credential: { apiKey: `${secret}-2` },
    });
    expect(changed).toMatchObject({ status: 200, data: { result: 'unknown' } });
    const updated = await call(key, 'update_integration_credential', {
      teamId,
      credentialId,
      credential: { apiKey: `${secret}-2` },
    });
    expect(updated).toMatchObject({ status: 200, data: { label: 'Reader' } });
    const options = await call(key, 'list_integration_options', { teamId });
    expect(options).toMatchObject({ status: 200, data: [{ id: credentialId, kind: 'tool' }] });
    const listed = await call(key, 'list_integration_credentials', { teamId });

    for (const response of [created, checked, changed, updated, options, listed]) {
      expect(response.text).not.toContain(secret);
    }

    const tool = await call(key, 'create_configured_tool', {
      teamId,
      toolKey: 'jina_reader',
      credentialId,
    });
    expect(tool).toMatchObject({ status: 201, data: { toolKey: 'jina_reader' } });
    expect(tool.text).not.toContain(secret);
    expect(
      await call(key, 'delete_configured_tool', { teamId, agentToolId: tool.data.id }),
    ).toMatchObject({ status: 204 });
    expect(
      await call(key, 'delete_integration_credential', { teamId, credentialId }),
    ).toMatchObject({ status: 204 });
  });

  it('refuses a member without the permission', async () => {
    const { api, teamId, workspaceId } = await setup();
    const reader = await createRole(api, 'MKT', {
      name: 'Reader',
      permissions: { work_items: { read: true } },
    });
    const member = await signUpTestUser();
    const invite = await api
      .projects({ projectKey: 'MKT' })
      .invites.post({ email: member.email, role: 'member', roleId: reader.data!.id });
    await authedApi(member.cookie).invites({ token: invite.data!.token }).accept.post();
    const memberKey = await keyOf(member.userId);

    for (const [name, args] of [
      ['create_integration_credential', { teamId, integrationKey: 'jina', credential: {} }],
      ['create_configured_tool', { teamId, toolKey: 'jina_reader' }],
      ['list_used_model_prices', { workspaceId }],
      ['list_team_agent_run_queue', { teamId }],
      ['get_team_agent_analytics', { teamId }],
    ] as const) {
      const result = await call(memberKey, name, args);
      expect(result.isError).toBe(true);
      expect([403, 404]).toContain(result.status);
    }
  });

  it('refuses the team tools while the team is closed to MCP', async () => {
    const { api, key, teamId, agentId } = await setup();
    await api.teams({ teamId }).mcp.patch({ enabled: false });

    for (const [name, args] of [
      ['list_ai_agent_runs', { teamId, agentId }],
      ['list_ai_agent_traces', { teamId, agentId }],
      ['get_team_agent_analytics', { teamId }],
      ['list_integration_options', { teamId }],
      ['create_integration_credential', { teamId, integrationKey: 'jina', credential: {} }],
      ['create_configured_tool', { teamId, toolKey: 'jina_reader' }],
      ['list_team_agent_run_queue', { teamId }],
    ] as const) {
      expect(await call(key, name, args)).toMatchObject({ isError: true, status: 403 });
    }
  });

  it('refuses the project tools for a project MCP does not reach', async () => {
    const { api, key, teamId, mkt, agentId } = await setup();
    const sent = await api
      .projects({ projectKey: 'MKT' })
      ['ai-agents']({ agentId })
      .chat.post({ prompt: 'Hello' });
    const run = await call(key, 'run_ai_agent', { projectKey: 'MKT', agentId, prompt: 'Go' });
    await closeProject(api, teamId, mkt);
    const ids = { projectKey: 'MKT', agentId, threadId: sent.data!.threadId };

    for (const [name, args] of [
      ['list_project_agents', { projectKey: 'MKT' }],
      ['list_chat_threads', { projectKey: 'MKT' }],
      ['list_chat_thread_messages', ids],
      ['delete_chat_thread', ids],
      ['list_project_agent_run_queue', { projectKey: 'MKT' }],
      ['get_agent_run_transcript', { runId: run.data.runId }],
    ] as const) {
      expect(await call(key, name, args)).toMatchObject({ isError: true, status: 403 });
    }
  });

  it('refuses a trace of another project to a request bound to one', async () => {
    const { owner, teamId, agentId, mkt, ops } = await setup();
    await seedTrace('trace-ops', { agentId, teamId, projectId: ops });
    const bound = authedApi(owner.cookie, { 'x-agent-project': String(mkt) });
    const agent = bound.teams({ teamId })['ai-agents']({ agentId });
    expect((await agent.traces({ traceId: 'trace-ops' }).get()).status).toBe(403);
    expect((await agent.traces.get({ query: {} })).data!.items).toEqual([]);
  });
});
