import { beforeEach, describe, expect, it } from 'bun:test';
import { SpanType } from '@mastra/core/observability';
import { auth } from '@repo/auth';
import { agentRun, db } from '@repo/db';
import { app, authedApi, createProject, ownWorkspaceId } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { mcpRpc } from '#tests/helpers/mcp';
import { createAgent, projectIdOf, teamOf } from '#tests/helpers/agents';
import { createRole } from '#tests/helpers/roles';
import { getStore } from '#modules/agents/core/runtime/store';

// GET /teams/:teamId/agent-analytics/extras and GET /workspaces/:workspaceId/agent-analytics/
// extras. The routes are the edition's, so Treaty, typed on the core app, cannot drive them.
// The spans are seeded the way the exporter writes them, as in the core analytics test.

async function read(cookie: string, path: string) {
  const res = await app.handle(new Request(`http://localhost${path}`, { headers: { cookie } }));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: res.status, data: (await res.json()) as any };
}

const teamExtras = (cookie: string, teamId: number, query = '') =>
  read(cookie, `/teams/${teamId}/agent-analytics/extras${query}`);
const workspaceExtras = (cookie: string, workspaceId: number, query = '') =>
  read(cookie, `/workspaces/${workspaceId}/agent-analytics/extras${query}`);

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

interface Seed {
  metadata: Record<string, unknown>;
  startedAt: Date;
  durationMs: number;
  inputTokens: number;
  failed?: boolean;
  tools: { name: string; failed?: boolean }[];
}

async function seedRun(traceId: string, seed: Seed) {
  await getStore().init();
  const store = (await getStore().getStore('observability'))!;
  const { startedAt } = seed;
  const root = `${traceId}-root`;
  await store.createSpan({
    span: {
      traceId,
      spanId: root,
      name: 'agent run',
      spanType: SpanType.AGENT_RUN,
      isEvent: false,
      startedAt,
      endedAt: new Date(startedAt.getTime() + seed.durationMs),
      ...(seed.failed ? { error: { message: 'boom' } } : {}),
      metadata: seed.metadata,
    },
  });
  await store.createSpan({
    span: {
      traceId,
      spanId: `${traceId}-model`,
      parentSpanId: root,
      name: 'inference: 0',
      spanType: SpanType.MODEL_INFERENCE,
      isEvent: false,
      startedAt,
      endedAt: new Date(startedAt.getTime() + 100),
      attributes: {
        provider: 'openai',
        model: 'gpt-5-mini',
        usage: { inputTokens: seed.inputTokens, outputTokens: 0 },
      },
    },
  });
  for (const [index, tool] of seed.tools.entries()) {
    await store.createSpan({
      span: {
        traceId,
        spanId: `${traceId}-tool-${index}`,
        parentSpanId: root,
        name: `tool: '${tool.name}'`,
        entityName: tool.name,
        spanType: SpanType.TOOL_CALL,
        isEvent: false,
        startedAt,
        endedAt: new Date(startedAt.getTime() + 50),
        ...(tool.failed ? { error: { message: 'tool failed' } } : {}),
      },
    });
  }
}

// Two agents in MKT: Scout runs from a mention and from the Daily triage schedule, which
// fails with a failed tool call; Writer is chatted with. One Scout run in OPS, and one
// before the window.
async function setup() {
  const owner = await signUpTestUser({ name: 'Owner' });
  const api = authedApi(owner.cookie);
  await createProject(api, { key: 'MKT', name: 'Marketing' });
  await createProject(api, { key: 'OPS', name: 'Operations' });
  const teamId = await teamOf(api, 'MKT');
  const mkt = await projectIdOf(api, 'MKT');
  const ops = await projectIdOf(api, 'OPS');
  const scout = (
    await createAgent(api, 'MKT', { name: 'Scout', username: 'scout', kind: 'internal' })
  ).data!.agent.id;
  const writer = (
    await createAgent(api, 'MKT', { name: 'Writer', username: 'writer', kind: 'internal' })
  ).data!.agent.id;
  const schedule = (
    await api.projects({ projectKey: 'MKT' })['agent-schedules'].post({
      agentId: scout,
      name: 'Daily triage',
      prompt: 'Triage.',
      cron: '0 9 * * *',
    })
  ).data!;

  const [mention, scheduled, inOps] = await db
    .insert(agentRun)
    .values([
      {
        agentId: scout,
        projectId: mkt,
        prompt: 'Look',
        trigger: 'mention',
        requestedByUserId: owner.userId,
      },
      { agentId: scout, projectId: mkt, prompt: 'Triage', trigger: 'schedule' },
      {
        agentId: scout,
        projectId: ops,
        prompt: 'Ops',
        trigger: 'mention',
        requestedByUserId: owner.userId,
      },
    ])
    .returning();
  const base = { teamId, projectId: mkt };
  await seedRun('ex-mention', {
    metadata: { ...base, agentId: scout, runId: mention!.id, trigger: 'mention' },
    startedAt: daysAgo(1),
    durationMs: 2000,
    inputTokens: 1_000_000,
    tools: [{ name: 'create_issue' }],
  });
  await seedRun('ex-schedule', {
    metadata: {
      ...base,
      agentId: scout,
      runId: scheduled!.id,
      trigger: 'schedule',
      scheduleId: schedule.id,
    },
    startedAt: daysAgo(1),
    durationMs: 4000,
    inputTokens: 400_000,
    failed: true,
    tools: [{ name: 'create_issue' }, { name: 'search_issues', failed: true }],
  });
  await seedRun('ex-chat', {
    metadata: { ...base, agentId: writer, userId: owner.userId },
    startedAt: daysAgo(1),
    durationMs: 6000,
    inputTokens: 200_000,
    tools: [{ name: 'create_issue' }],
  });
  await seedRun('ex-ops', {
    metadata: { teamId, projectId: ops, agentId: scout, runId: inOps!.id, trigger: 'mention' },
    startedAt: daysAgo(2),
    durationMs: 1000,
    inputTokens: 100,
    tools: [],
  });
  await seedRun('ex-old', {
    metadata: { ...base, agentId: writer, userId: owner.userId },
    startedAt: daysAgo(40),
    durationMs: 1000,
    inputTokens: 100,
    tools: [{ name: 'old_tool' }],
  });
  return { owner, api, teamId, mkt, ops, schedule, writer };
}

// openai/gpt-5-mini: 2.5e-7 per input token.
const PER_INPUT = 0.25 / 1_000_000;

describe('agent analytics extras', () => {
  beforeEach(resetDb);

  it('splits the runs of a team by person, trigger and schedule, with tools and run time', async () => {
    const { owner, teamId, schedule } = await setup();

    const { status, data } = await teamExtras(owner.cookie, teamId, '?days=30');

    expect(status).toBe(200);
    expect(data.byPerson).toHaveLength(1);
    expect(data.byPerson[0]).toMatchObject({
      userId: owner.userId,
      name: 'Owner',
      runs: 3,
      inputTokens: 1_200_100,
      outputTokens: 0,
    });
    expect(data.byPerson[0].cost).toBeCloseTo(1_200_100 * PER_INPUT, 6);

    const triggers = Object.fromEntries(
      data.byTrigger.map((row: { trigger: string }) => [row.trigger, row]),
    );
    expect(Object.keys(triggers).sort()).toEqual(['chat', 'mention', 'schedule']);
    expect(triggers.mention).toMatchObject({ runs: 2 });
    expect(triggers.schedule.cost).toBeCloseTo(400_000 * PER_INPUT, 6);
    expect(triggers.chat).toMatchObject({ runs: 1 });

    expect(data.bySchedule).toHaveLength(1);
    expect(data.bySchedule[0]).toMatchObject({
      scheduleId: schedule.id,
      name: 'Daily triage',
      runs: 1,
      failures: 1,
    });
    expect(data.bySchedule[0].cost).toBeCloseTo(400_000 * PER_INPUT, 6);

    expect(data.tools).toEqual([
      { tool: 'create_issue', calls: 3, failures: 0 },
      { tool: 'search_issues', calls: 1, failures: 1 },
    ]);

    // Day 1: 2000, 4000 and 6000 ms; day 2: the OPS run.
    expect(data.runTime).toHaveLength(2);
    expect(data.runTime[0]).toMatchObject({ medianMs: 1000, p95Ms: 1000 });
    expect(data.runTime[1]).toMatchObject({ medianMs: 4000, p95Ms: 5800 });
  });

  it('narrows a team to the projects asked for', async () => {
    const { owner, teamId, ops } = await setup();

    const { data } = await teamExtras(owner.cookie, teamId, `?projectIds=${ops}`);

    expect(data.byTrigger).toEqual([expect.objectContaining({ trigger: 'mention', runs: 1 })]);
    expect(data.bySchedule).toEqual([]);
    expect(data.tools).toEqual([]);
  });

  it('shows a member with usage only the projects where their role grants it', async () => {
    const { api, teamId } = await setup();
    const role = await createRole(api, 'OPS', {
      name: 'Spend watcher',
      permissions: { agent_usage: { read: true } },
    });
    const member = await signUpTestUser({ name: 'Watcher' });
    const invite = await api
      .projects({ projectKey: 'OPS' })
      .invites.post({ email: member.email, role: 'member', roleId: role.data!.id });
    await authedApi(member.cookie).invites({ token: invite.data!.token }).accept.post();

    const { status, data } = await teamExtras(member.cookie, teamId);

    expect(status).toBe(200);
    expect(data.byPerson).toEqual([expect.objectContaining({ name: 'Owner', runs: 1 })]);
    expect(data.bySchedule).toEqual([]);
  });

  it("leaves another person's chat out of a member's person figures", async () => {
    const { api, teamId, mkt, writer } = await setup();
    const role = await createRole(api, 'MKT', {
      name: 'Spend watcher',
      permissions: { agent_usage: { read: true } },
    });
    const member = await signUpTestUser({ name: 'Watcher' });
    const invite = await api
      .projects({ projectKey: 'MKT' })
      .invites.post({ email: member.email, role: 'member', roleId: role.data!.id });
    await authedApi(member.cookie).invites({ token: invite.data!.token }).accept.post();
    await seedRun('ex-member-chat', {
      metadata: { teamId, projectId: mkt, agentId: writer, userId: member.userId },
      startedAt: daysAgo(1),
      durationMs: 1000,
      inputTokens: 10,
      tools: [],
    });

    const { data } = await teamExtras(member.cookie, teamId);

    const people = Object.fromEntries(
      data.byPerson.map((row: { name: string }) => [row.name, row]),
    );
    expect(people.Owner).toMatchObject({ runs: 1, inputTokens: 1_000_000 });
    expect(people.Watcher).toMatchObject({ runs: 1, inputTokens: 10 });
    expect(data.byTrigger).toContainEqual(expect.objectContaining({ trigger: 'chat', runs: 2 }));

    await api.workspaces({ workspaceId: await ownWorkspaceId(api) }).managers.post({
      userId: member.userId,
    });
    const managed = await workspaceExtras(member.cookie, await ownWorkspaceId(api));
    expect(managed.data.byPerson).toEqual([
      expect.objectContaining({ name: 'Owner', runs: 3 }),
      expect.objectContaining({ name: 'Watcher', runs: 1 }),
    ]);
  });

  it('closes the team panels to a member whose role does not grant usage', async () => {
    const { api, teamId } = await setup();
    const role = await createRole(api, 'MKT', {
      name: 'Agent handler',
      permissions: { ai_agents: { read: true } },
    });
    const member = await signUpTestUser({ name: 'Handler' });
    const invite = await api
      .projects({ projectKey: 'MKT' })
      .invites.post({ email: member.email, role: 'member', roleId: role.data!.id });
    await authedApi(member.cookie).invites({ token: invite.data!.token }).accept.post();

    expect((await teamExtras(member.cookie, teamId)).status).toBe(403);
  });

  it('refuses a window out of range and a project list that is not ids', async () => {
    const { owner, teamId } = await setup();
    expect((await teamExtras(owner.cookie, teamId, '?days=0')).status).toBe(400);
    expect((await teamExtras(owner.cookie, teamId, '?days=366')).status).toBe(400);
    expect((await teamExtras(owner.cookie, teamId, '?projectIds=abc')).status).toBe(400);
  });

  it('reads every team of the workspace for its managers only', async () => {
    const { owner, api } = await setup();
    const workspaceId = await ownWorkspaceId(api);

    const { status, data } = await workspaceExtras(owner.cookie, workspaceId, '?days=30');
    expect(status).toBe(200);
    expect(data.byPerson[0]).toMatchObject({ runs: 3 });
    expect(data.tools).toHaveLength(2);

    const role = await createRole(api, 'MKT', {
      name: 'Spend watcher',
      permissions: { agent_usage: { read: true } },
    });
    const member = await signUpTestUser({ name: 'Watcher' });
    const invite = await api
      .projects({ projectKey: 'MKT' })
      .invites.post({ email: member.email, role: 'member', roleId: role.data!.id });
    await authedApi(member.cookie).invites({ token: invite.data!.token }).accept.post();
    expect((await workspaceExtras(member.cookie, workspaceId)).status).toBe(404);

    const stranger = await signUpTestUser({ name: 'Stranger' });
    expect((await workspaceExtras(stranger.cookie, workspaceId)).status).toBe(404);
  });

  it('leaves a project closed to MCP out over MCP', async () => {
    const { owner, api, teamId, ops } = await setup();
    await api.teams({ teamId }).mcp.patch({ projects: [{ projectId: ops, enabled: false }] });
    const { key } = await auth.api.createApiKey({ body: { userId: owner.userId, name: 'ex' } });
    const workspaceId = await ownWorkspaceId(api);

    for (const [name, args] of [
      ['get_team_agent_analytics_extras', { teamId }],
      ['get_workspace_agent_analytics_extras', { workspaceId }],
    ] as const) {
      const result = await mcpRpc(key, 'tools/call', { name, arguments: args });
      expect(result.structuredContent?.status).toBe(200);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data = result.structuredContent?.data as any;
      expect(data.byPerson[0]).toMatchObject({ runs: 2 });
      expect(data.runTime).toHaveLength(1);
    }

    expect((await teamExtras(owner.cookie, teamId)).data.byPerson[0].runs).toBe(3);
  });
});
