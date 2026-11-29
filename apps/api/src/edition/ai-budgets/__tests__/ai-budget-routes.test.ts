import { beforeEach, describe, expect, it } from 'bun:test';
import { SpanType } from '@mastra/core/observability';
import { auth } from '@repo/auth';
import { app, authedApi, createProject, ownWorkspaceId } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { mcpRpc, untaggedRoutes } from '#tests/helpers/mcp';
import { createAgent, projectIdOf, teamOf } from '#tests/helpers/agents';
import { getStore } from '#modules/agents/core/runtime/store';

// The AI budget routes. They are the edition's, so Treaty, typed on the core app, cannot
// drive them. openai/gpt-5-mini costs USD 0.25 per million input tokens.

async function call(
  cookie: string,
  method: string,
  path: string,
  body?: unknown,
  credential: Record<string, string> = { cookie },
) {
  const res = await app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers: { ...credential, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }),
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: res.status, data: (res.status === 204 ? null : await res.json()) as any };
}

let traces = 0;
async function seedCall(meta: { teamId: number; projectId: number; agentId: number }, usd: number) {
  await getStore().init();
  const store = (await getStore().getStore('observability'))!;
  const traceId = `budget-route-${++traces}`;
  const startedAt = new Date();
  await store.createSpan({
    span: {
      traceId,
      spanId: `${traceId}-root`,
      name: 'agent run',
      spanType: SpanType.AGENT_RUN,
      isEvent: false,
      startedAt,
      endedAt: startedAt,
      metadata: meta,
    },
  });
  await store.createSpan({
    span: {
      traceId,
      spanId: `${traceId}-model`,
      parentSpanId: `${traceId}-root`,
      name: 'inference: 0',
      spanType: SpanType.MODEL_INFERENCE,
      isEvent: false,
      startedAt,
      endedAt: startedAt,
      attributes: {
        provider: 'openai',
        model: 'gpt-5-mini',
        usage: { inputTokens: usd * 4_000_000, outputTokens: 0 },
      },
    },
  });
}

async function setup() {
  const owner = await signUpTestUser({ name: 'Owner' });
  const api = authedApi(owner.cookie);
  await createProject(api, { key: 'MKT', name: 'Marketing' });
  await createProject(api, { key: 'OPS', name: 'Operations' });
  const teamId = await teamOf(api, 'MKT');
  const mkt = await projectIdOf(api, 'MKT');
  const ops = await projectIdOf(api, 'OPS');
  const workspaceId = await ownWorkspaceId(api);
  const agent = (
    await createAgent(api, 'MKT', { name: 'Scout', username: 'scout', kind: 'internal' })
  ).data!.agent;
  await seedCall({ teamId, projectId: mkt, agentId: agent.id }, 3);
  await seedCall({ teamId, projectId: ops, agentId: agent.id }, 1);
  const join = async (role: 'owner' | 'manager' | 'member') => {
    const user = await signUpTestUser({ team: false });
    const invite = await api.teams({ teamId }).invites.post({ email: user.email, role });
    await authedApi(user.cookie).invites({ token: invite.data!.token }).accept.post();
    return user;
  };
  return { owner, api, teamId, mkt, ops, workspaceId, agent, join };
}

const budgetsPath = (workspaceId: number) => `/workspaces/${workspaceId}/ai-budgets`;

describe('AI budget routes', () => {
  beforeEach(resetDb);

  it('adds, lists, changes and removes budgets with their spend', async () => {
    const { owner, workspaceId, teamId, agent } = await setup();
    const path = budgetsPath(workspaceId);

    const empty = await call(owner.cookie, 'GET', path);
    expect(empty.status).toBe(200);
    expect(empty.data).toMatchObject({ limit: null, left: null, budgets: [] });
    expect(empty.data.spent).toBeCloseTo(4, 6);
    expect(empty.data.month).toBe(new Date().toISOString().slice(0, 7));
    expect(empty.data.dailySpend).toHaveLength(new Date().getUTCDate());
    expect(empty.data.dailySpend.at(-1).cost).toBeCloseTo(4, 6);
    expect(empty.data.forecast).toBeGreaterThanOrEqual(4 - 1e-9);

    const whole = await call(owner.cookie, 'POST', path, {
      scope: 'workspace',
      monthlyLimitUsd: 10,
    });
    expect(whole.status).toBe(201);
    expect(whole.data).toMatchObject({
      scope: 'workspace',
      teamId: null,
      agentId: null,
      monthlyLimitUsd: 10,
      usedUp: false,
    });
    const teamBudget = await call(owner.cookie, 'POST', path, {
      scope: 'team',
      teamId,
      monthlyLimitUsd: 4,
    });
    expect(teamBudget.data).toMatchObject({ scope: 'team', teamId, usedUp: true, left: 0 });
    const agentBudget = await call(owner.cookie, 'POST', path, {
      scope: 'agent',
      agentId: agent.id,
      monthlyLimitUsd: 1_000_000,
    });
    expect(agentBudget.data).toMatchObject({ scope: 'agent', name: 'Scout' });

    const listed = await call(owner.cookie, 'GET', path);
    expect(listed.data).toMatchObject({ limit: 10 });
    expect(listed.data.left).toBeCloseTo(6, 6);
    expect(listed.data.budgets.map((b: { scope: string }) => b.scope)).toEqual([
      'workspace',
      'team',
      'agent',
    ]);

    const changed = await call(owner.cookie, 'PATCH', `/ai-budgets/${teamBudget.data.id}`, {
      monthlyLimitUsd: 12.5,
    });
    expect(changed.status).toBe(200);
    expect(changed.data).toMatchObject({ monthlyLimitUsd: 12.5, usedUp: false });

    expect((await call(owner.cookie, 'DELETE', `/ai-budgets/${whole.data.id}`)).status).toBe(204);
    expect((await call(owner.cookie, 'DELETE', `/ai-budgets/${whole.data.id}`)).status).toBe(404);
    expect((await call(owner.cookie, 'GET', path)).data.budgets).toHaveLength(2);
  });

  it('reads an earlier month', async () => {
    const { owner, workspaceId } = await setup();

    const { status, data } = await call(
      owner.cookie,
      'GET',
      `${budgetsPath(workspaceId)}?month=2025-02`,
    );

    expect(status).toBe(200);
    expect(data).toMatchObject({ month: '2025-02', spent: 0, forecast: 0 });
    expect(data.dailySpend).toHaveLength(28);
    expect(
      (await call(owner.cookie, 'GET', `${budgetsPath(workspaceId)}?month=2025-13`)).status,
    ).toBe(400);
  });

  it('validates the limit, the target and one budget per target', async () => {
    const { owner, workspaceId, teamId, agent, api } = await setup();
    const path = budgetsPath(workspaceId);
    const post = (body: unknown) => call(owner.cookie, 'POST', path, body);

    expect((await post({ scope: 'workspace', monthlyLimitUsd: 0 })).status).toBe(400);
    expect((await post({ scope: 'workspace', monthlyLimitUsd: 1_000_000.01 })).status).toBe(400);
    expect((await post({ scope: 'team', monthlyLimitUsd: 5 })).status).toBe(400);
    expect((await post({ scope: 'workspace', teamId, monthlyLimitUsd: 5 })).status).toBe(400);
    expect(
      (await post({ scope: 'team', agentId: agent.id, teamId, monthlyLimitUsd: 5 })).status,
    ).toBe(400);
    expect((await post({ scope: 'team', teamId: 999_999, monthlyLimitUsd: 5 })).status).toBe(404);
    const external = (
      await createAgent(api, 'MKT', { name: 'Remote', username: 'remote', kind: 'external' })
    ).data!.agent;
    expect((await post({ scope: 'agent', agentId: external.id, monthlyLimitUsd: 5 })).status).toBe(
      400,
    );

    expect((await post({ scope: 'team', teamId, monthlyLimitUsd: 0.01 })).status).toBe(201);
    const twice = await post({ scope: 'team', teamId, monthlyLimitUsd: 9 });
    expect(twice.status).toBe(409);
    expect((await post({ scope: 'workspace', monthlyLimitUsd: 1 })).status).toBe(201);
    expect((await post({ scope: 'workspace', monthlyLimitUsd: 2 })).status).toBe(409);

    const id = (await call(owner.cookie, 'GET', path)).data.budgets[0].id;
    expect(
      (await call(owner.cookie, 'PATCH', `/ai-budgets/${id}`, { monthlyLimitUsd: -1 })).status,
    ).toBe(400);
  });

  it('keeps budgets to the workspace they belong to', async () => {
    const { owner, workspaceId, teamId, agent } = await setup();
    const own = await call(owner.cookie, 'POST', budgetsPath(workspaceId), {
      scope: 'workspace',
      monthlyLimitUsd: 5,
    });
    const other = await signUpTestUser({ name: 'Other' });
    const otherApi = authedApi(other.cookie);
    const otherWorkspace = await ownWorkspaceId(otherApi);
    const path = budgetsPath(otherWorkspace);

    expect(
      (await call(other.cookie, 'POST', path, { scope: 'team', teamId, monthlyLimitUsd: 5 }))
        .status,
    ).toBe(404);
    expect(
      (
        await call(other.cookie, 'POST', path, {
          scope: 'agent',
          agentId: agent.id,
          monthlyLimitUsd: 5,
        })
      ).status,
    ).toBe(404);
    expect((await call(other.cookie, 'GET', budgetsPath(workspaceId))).status).toBe(404);
    expect(
      (await call(other.cookie, 'PATCH', `/ai-budgets/${own.data.id}`, { monthlyLimitUsd: 1 }))
        .status,
    ).toBe(404);
    expect((await call(other.cookie, 'DELETE', `/ai-budgets/${own.data.id}`)).status).toBe(404);
    expect((await call(other.cookie, 'GET', `/teams/${teamId}/ai-budgets`)).status).toBe(404);

    // Their own workspace's figures leave ours out.
    const theirs = await call(other.cookie, 'GET', path);
    expect(theirs.data).toMatchObject({ spent: 0, budgets: [] });
  });

  it('lets workspace admins manage budgets, and team owners and managers read their team’s', async () => {
    const { owner, api, workspaceId, teamId, agent, join } = await setup();
    const path = budgetsPath(workspaceId);
    const admin = await join('member');
    await api.workspaces({ workspaceId }).managers.post({ userId: admin.userId });

    const created = await call(admin.cookie, 'POST', path, {
      scope: 'workspace',
      monthlyLimitUsd: 50,
    });
    expect(created.status).toBe(201);
    await call(owner.cookie, 'POST', path, {
      scope: 'agent',
      agentId: agent.id,
      monthlyLimitUsd: 2,
    });
    expect((await call(admin.cookie, 'GET', path)).status).toBe(200);
    expect(
      (await call(admin.cookie, 'PATCH', `/ai-budgets/${created.data.id}`, { monthlyLimitUsd: 60 }))
        .status,
    ).toBe(200);

    // A budget of another team of the workspace does not apply to this one.
    const otherTeam = (await api.teams.post({ name: 'Elsewhere', slug: 'elsewhere', workspaceId }))
      .data!;
    await call(owner.cookie, 'POST', path, {
      scope: 'team',
      teamId: otherTeam.id,
      monthlyLimitUsd: 3,
    });

    for (const rank of ['owner', 'manager'] as const) {
      const person = await join(rank);
      const read = await call(person.cookie, 'GET', `/teams/${teamId}/ai-budgets`);
      expect(read.status).toBe(200);
      expect(read.data.budgets).toMatchObject([
        { scope: 'workspace', monthlyLimitUsd: 60 },
        { scope: 'agent', agentId: agent.id, usedUp: true },
      ]);
      expect((await call(person.cookie, 'GET', path)).status).toBe(404);
      expect(
        (await call(person.cookie, 'POST', path, { scope: 'workspace', monthlyLimitUsd: 1 }))
          .status,
      ).toBe(404);
      expect(
        (
          await call(person.cookie, 'PATCH', `/ai-budgets/${created.data.id}`, {
            monthlyLimitUsd: 999,
          })
        ).status,
      ).toBe(404);
      expect((await call(person.cookie, 'DELETE', `/ai-budgets/${created.data.id}`)).status).toBe(
        404,
      );
    }

    const member = await join('member');
    expect((await call(member.cookie, 'GET', `/teams/${teamId}/ai-budgets`)).status).toBe(403);
    expect((await call(member.cookie, 'GET', path)).status).toBe(404);
  });

  it('changes budgets only from a browser session', async () => {
    const { owner, workspaceId } = await setup();
    const path = budgetsPath(workspaceId);
    const created = await call(owner.cookie, 'POST', path, {
      scope: 'workspace',
      monthlyLimitUsd: 5,
    });
    const { key } = await auth.api.createApiKey({ body: { userId: owner.userId, name: 'cli' } });
    const withKey = (method: string, target: string, body?: unknown) =>
      call('', method, target, body, { 'x-api-key': key });

    const reason = { error: 'AI budgets are changed from a browser session' };
    const post = await withKey('POST', path, { scope: 'workspace', monthlyLimitUsd: 7 });
    expect(post).toMatchObject({ status: 403, data: reason });
    const patch = await withKey('PATCH', `/ai-budgets/${created.data.id}`, {
      monthlyLimitUsd: 999,
    });
    expect(patch).toMatchObject({ status: 403, data: reason });
    const del = await withKey('DELETE', `/ai-budgets/${created.data.id}`);
    expect(del).toMatchObject({ status: 403, data: reason });
    expect((await withKey('GET', path)).status).toBe(200);

    const after = await call(owner.cookie, 'GET', path);
    expect(after.data.budgets).toMatchObject([{ id: created.data.id, monthlyLimitUsd: 5 }]);
  });

  it('offers only the reads over MCP, leaving out projects closed to MCP', async () => {
    const { owner, api, workspaceId, teamId, ops } = await setup();
    await call(owner.cookie, 'POST', budgetsPath(workspaceId), {
      scope: 'team',
      teamId,
      monthlyLimitUsd: 10,
    });
    await api.teams({ teamId }).mcp.patch({ projects: [{ projectId: ops, enabled: false }] });
    const { key } = await auth.api.createApiKey({ body: { userId: owner.userId, name: 'mcp' } });

    expect(untaggedRoutes((route) => route.includes('ai-budgets')).sort()).toEqual([
      'DELETE /ai-budgets/:budgetId',
      'PATCH /ai-budgets/:budgetId',
      'POST /workspaces/:workspaceId/ai-budgets',
    ]);
    const listed = await mcpRpc(key, 'tools/list');
    const names = (listed.tools as { name: string }[]).map((tool) => tool.name);
    const budgetTools = names.filter((name) => name.includes('ai_budget'));
    expect(budgetTools.sort()).toEqual(['get_workspace_ai_budgets', 'list_team_ai_budgets']);

    const workspace = await mcpRpc(key, 'tools/call', {
      name: 'get_workspace_ai_budgets',
      arguments: { workspaceId },
    });
    expect(workspace.structuredContent?.status).toBe(200);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const figures = workspace.structuredContent?.data as any;
    expect(figures.spent).toBeCloseTo(3, 6);
    expect(figures.budgets[0].spent).toBeCloseTo(3, 6);

    const team = await mcpRpc(key, 'tools/call', {
      name: 'list_team_ai_budgets',
      arguments: { teamId },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((team.structuredContent?.data as any).budgets[0].spent).toBeCloseTo(3, 6);

    expect((await call(owner.cookie, 'GET', budgetsPath(workspaceId))).data.spent).toBeCloseTo(
      4,
      6,
    );
  });
});
