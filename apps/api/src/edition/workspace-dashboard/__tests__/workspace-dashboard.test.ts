import { beforeEach, describe, expect, it } from 'bun:test';
import { SpanType } from '@mastra/core/observability';
import { auth } from '@repo/auth';
import { app, authedApi, createProject, ownWorkspaceId, type Api } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { mcpRpc } from '#tests/helpers/mcp';
import { createAgent } from '#tests/helpers/agents';
import { getStore } from '#modules/agents/core/runtime/store';

// GET /workspaces/:workspaceId/dashboard. The route is the edition's, so Treaty, typed on
// the core app, cannot drive it.
async function dashboard(cookie: string, workspaceId: number, days?: number) {
  const query = days === undefined ? '' : `?days=${days}`;
  const res = await app.handle(
    new Request(`http://localhost/workspaces/${workspaceId}/dashboard${query}`, {
      headers: { cookie },
    }),
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: res.status, data: (await res.json()) as any };
}

async function mcpDashboard(apiKey: string, workspaceId: number) {
  const result = await mcpRpc(apiKey, 'tools/call', {
    name: 'get_workspace_dashboard',
    arguments: { workspaceId },
  });
  return {
    status: result.structuredContent?.status as number,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    data: result.structuredContent?.data as any,
  };
}

const today = () => new Date().toISOString().slice(0, 10);

async function seedRun(traceId: string, metadata: Record<string, unknown>) {
  await getStore().init();
  const store = (await getStore().getStore('observability'))!;
  const startedAt = new Date();
  await store.createSpan({
    span: {
      traceId,
      spanId: `${traceId}-root`,
      name: 'agent run',
      spanType: SpanType.AGENT_RUN,
      isEvent: false,
      startedAt,
      endedAt: new Date(startedAt.getTime() + 1000),
      metadata,
    },
  });
}

async function issueIn(api: Api, projectKey: string, title: string) {
  const view = (await api.projects({ projectKey }).get()).data!;
  const created = await api.projects({ projectKey }).issues.post({
    columnId: view.columns[0]!.id,
    title,
  });
  return { issue: created.data!, columns: view.columns };
}

// Two teams: Marketing with MKT and an archived OLD, Ops with OPS. A member in Marketing,
// an agent with a schedule in MKT, worklogs and one finished issue.
async function setup() {
  const owner = await signUpTestUser({ name: 'Owner' });
  const api = authedApi(owner.cookie);
  const workspaceId = await ownWorkspaceId(api);
  const mkt = (await createProject(api, { key: 'MKT', name: 'Marketing' })).data!;
  const old = (await createProject(api, { key: 'OLD', name: 'Old' })).data!;
  const ops = (await api.teams.post({ name: 'Ops', slug: 'ops', workspaceId })).data!;
  const opsProject = (
    await api.teams({ teamId: ops.id }).projects.post({ key: 'OPS', name: 'Ops' })
  ).data!;

  const member = await signUpTestUser({ name: 'Member', team: false });
  const invite = await api
    .teams({ teamId: mkt.teamId })
    .invites.post({ email: member.email, role: 'member' });
  await authedApi(member.cookie).invites({ token: invite.data!.token }).accept.post();

  const first = await issueIn(api, 'MKT', 'One');
  await issueIn(api, 'MKT', 'Two');
  await issueIn(api, 'OPS', 'Three');
  await issueIn(api, 'OLD', 'Archived away');
  const done = first.columns.find((c) => c.stateType === 'completed')!;
  await api.issues({ issueId: first.issue.id }).patch({ columnId: done.id });
  await api.issues({ issueId: first.issue.id }).worklogs.post({ spentOn: today(), minutes: 90 });
  await api.teams({ teamId: mkt.teamId }).projects({ projectId: old.id }).archive.post();

  const agent = (
    await createAgent(api, 'MKT', { name: 'Scout', username: 'scout', kind: 'internal' })
  ).data!.agent;
  await api.projects({ projectKey: 'MKT' })['agent-schedules'].post({
    agentId: agent.id,
    name: 'Daily triage',
    prompt: 'Triage.',
    cron: '0 9 * * *',
  });
  await seedRun(`dash-${crypto.randomUUID()}`, {
    agentId: agent.id,
    teamId: mkt.teamId,
    projectId: mkt.id,
  });

  return { owner, api, workspaceId, mkt, old, ops, opsProject, member, agent };
}

describe('workspace dashboard', () => {
  beforeEach(resetDb);

  it('reads the activity of the teams and projects of the workspace', async () => {
    const { owner, workspaceId, mkt, ops, agent } = await setup();

    const { status, data } = await dashboard(owner.cookie, workspaceId);

    expect(status).toBe(200);
    expect(data.summary).toMatchObject({
      teams: 2,
      projects: 2,
      people: 2,
      agents: 1,
      openIssues: 2,
      storageBytes: 0,
    });
    expect(data.agents.runsPerDay).toHaveLength(31);
    expect(data.agents.runsPerDay.at(-1)).toEqual({ day: today(), runs: 1 });
    expect(data.agents.top).toEqual([{ agentId: agent.id, name: 'Scout', runs: 1 }]);
    expect(data.schedules).toEqual([
      expect.objectContaining({
        name: 'Daily triage',
        agentId: agent.id,
        agentName: 'Scout',
        projectKey: 'MKT',
      }),
    ]);
    expect(data.time.minutesPerDay.at(-1)).toEqual({ day: today(), minutes: 90 });
    expect(data.time.top).toEqual([{ userId: owner.userId, name: 'Owner', minutes: 90 }]);
    expect(data.flow.created).toBe(3);
    expect(data.flow.completed).toBe(1);
    expect(data.flow.openByState.reduce((n: number, s: { count: number }) => n + s.count, 0)).toBe(
      2,
    );
    expect(data.projects.map((p: { key: string }) => p.key).sort()).toEqual(['MKT', 'OPS']);
    expect(data.projects.find((p: { key: string }) => p.key === 'MKT')).toMatchObject({
      projectId: mkt.id,
      openIssues: 1,
      health: 'on_track',
    });
    const teams = Object.fromEntries(data.teams.map((t: { teamId: number }) => [t.teamId, t]));
    expect(teams[mkt.teamId]).toMatchObject({ projects: 1, members: 2, openIssues: 1 });
    expect(teams[ops.id]).toMatchObject({ projects: 1, members: 1, openIssues: 1 });
  });

  it('leaves the runs of an archived project out', async () => {
    const { owner, workspaceId, mkt, old, agent } = await setup();
    await seedRun(`dash-${crypto.randomUUID()}`, {
      agentId: agent.id,
      teamId: mkt.teamId,
      projectId: old.id,
    });

    const { data } = await dashboard(owner.cookie, workspaceId);

    expect(data.agents.runsPerDay.at(-1)).toEqual({ day: today(), runs: 1 });
    expect(data.agents.top).toEqual([{ agentId: agent.id, name: 'Scout', runs: 1 }]);
  });

  it('takes the window in days and refuses one out of range', async () => {
    const { owner, workspaceId } = await setup();
    const week = await dashboard(owner.cookie, workspaceId, 7);
    expect(week.data.agents.runsPerDay).toHaveLength(8);
    expect((await dashboard(owner.cookie, workspaceId, 0)).status).toBe(400);
    expect((await dashboard(owner.cookie, workspaceId, 366)).status).toBe(400);
  });

  it('answers an admin and refuses a member and the manager of another workspace', async () => {
    const { api, workspaceId, member } = await setup();
    expect((await dashboard(member.cookie, workspaceId)).status).toBe(404);

    const stranger = await signUpTestUser({ name: 'Stranger' });
    const strangerWorkspace = await ownWorkspaceId(authedApi(stranger.cookie));
    expect((await dashboard(stranger.cookie, strangerWorkspace)).status).toBe(200);
    expect((await dashboard(stranger.cookie, workspaceId)).status).toBe(404);

    await api.workspaces({ workspaceId }).managers.post({ userId: member.userId });
    expect((await dashboard(member.cookie, workspaceId)).status).toBe(200);
  });

  it('leaves a project closed to MCP out over MCP', async () => {
    const { owner, api, workspaceId, ops, opsProject } = await setup();
    await api.teams({ teamId: ops.id }).mcp.patch({
      projects: [{ projectId: opsProject.id, enabled: false }],
    });
    const { key } = await auth.api.createApiKey({ body: { userId: owner.userId, name: 'dash' } });

    const { status, data } = await mcpDashboard(key, workspaceId);

    expect(status).toBe(200);
    expect(data.summary).toMatchObject({
      teams: 1,
      projects: 1,
      openIssues: 1,
      storageBytes: null,
    });
    expect(data.flow.created).toBe(2);
    expect(data.projects.map((p: { key: string }) => p.key)).toEqual(['MKT']);
    expect(data.teams.map((t: { name: string }) => t.name)).not.toContain('Ops');

    expect((await dashboard(owner.cookie, workspaceId)).data.summary.projects).toBe(2);
  });
});
