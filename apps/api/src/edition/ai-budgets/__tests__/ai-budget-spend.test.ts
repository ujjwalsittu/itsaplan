import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { SpanType } from '@mastra/core/observability';
import { agentRun, db, team, workspace } from '@repo/db';
import { eq } from 'drizzle-orm';
import { authedApi, createProject, ownWorkspaceId } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { createAgent, projectIdOf, teamOf } from '#tests/helpers/agents';
import { getAgentAnalytics, workspaceScope } from '#modules/agents/core/runtime/analytics';
import { getStore } from '#modules/agents/core/runtime/store';
import { processAgentRuns } from '#modules/agents/core/run-poller';
import { setRunRefusal } from '#modules/agents/core/run-refusal';
import { streamAgent, type AgentRunEvent } from '#modules/agents/core/runtime/index';
import { createBudget, listBudgets, monthOf, refusalFor } from '../service';

// The spend of a budget and the refusal it makes. The spans are seeded the way the
// exporter writes them, as in the core analytics test. openai/gpt-5-mini costs USD 0.25
// per million input tokens and USD 2.00 per million output tokens, so a call of 4,000,000
// input tokens and 1,000 output tokens costs USD 1.002.

const DOLLAR = 4_000_000;

let traces = 0;
async function seedCall(
  meta: { teamId: number; projectId: number; agentId: number },
  inputTokens: number,
  startedAt = new Date(),
  calledAt = startedAt,
) {
  await getStore().init();
  const store = (await getStore().getStore('observability'))!;
  const traceId = `budget-${++traces}`;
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
      startedAt: calledAt,
      endedAt: calledAt,
      attributes: {
        provider: 'openai',
        model: 'gpt-5-mini',
        usage: { inputTokens, outputTokens: 1000 },
      },
    },
  });
}

async function setup() {
  const owner = await signUpTestUser({ name: 'Owner' });
  const api = authedApi(owner.cookie);
  await createProject(api, { key: 'MKT', name: 'Marketing' });
  const teamId = await teamOf(api, 'MKT');
  const projectId = await projectIdOf(api, 'MKT');
  const workspaceId = await ownWorkspaceId(api);
  const agent = (
    await createAgent(api, 'MKT', { name: 'Scout', username: 'scout', kind: 'internal' })
  ).data!.agent;
  const other = (
    await createAgent(api, 'MKT', { name: 'Writer', username: 'writer', kind: 'internal' })
  ).data!.agent;
  const [teamRow] = await db.select().from(team).where(eq(team.id, teamId));
  const [workspaceRow] = await db.select().from(workspace).where(eq(workspace.id, workspaceId));
  return {
    owner,
    api,
    teamId,
    projectId,
    workspaceId,
    agent,
    other,
    teamName: teamRow!.name,
    workspaceName: workspaceRow!.name,
  };
}

const monthName = () =>
  new Date().toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

type Setup = Awaited<ReturnType<typeof setup>>;

// The work of each path, refused with the reason or let through. A run let through fails
// on the model: the agent has no model credential.
async function apiTask(s: Setup) {
  return s.api
    .projects({ projectKey: 'MKT' })
    ['ai-agents']({ agentId: s.agent.id })
    .run.post({ prompt: 'hi' });
}

async function chat(s: Setup): Promise<AgentRunEvent[]> {
  const events: AgentRunEvent[] = [];
  for await (const event of streamAgent(s.agent.id, s.projectId, 'hi', {
    callerUserId: s.owner.userId,
  })) {
    events.push(event);
  }
  return events;
}

async function mentionRun(s: Setup) {
  const columnId = (await s.api.projects({ projectKey: 'MKT' }).get()).data!.columns[0]!.id;
  const issue = (
    await s.api.projects({ projectKey: 'MKT' }).issues.post({ columnId, title: 'Task' })
  ).data!;
  await s.api.issues({ issueId: issue.id }).comments.post({ body: 'please review @scout' });
  await processAgentRuns();
  const [run] = await db.select().from(agentRun).where(eq(agentRun.issueId, issue.id));
  return run!;
}

describe('AI budget spend and refusal', () => {
  beforeEach(async () => {
    await resetDb();
    setRunRefusal(refusalFor);
  });
  afterEach(() => setRunRefusal());

  it('counts the same spend as the agent dashboard', async () => {
    const s = await setup();
    await seedCall({ teamId: s.teamId, projectId: s.projectId, agentId: s.agent.id }, 3 * DOLLAR);
    await seedCall({ teamId: s.teamId, projectId: s.projectId, agentId: s.other.id }, 300_001);
    await createBudget(s.workspaceId, { scope: 'workspace', monthlyLimitUsd: 100 }, null);
    await createBudget(
      s.workspaceId,
      { scope: 'agent', agentId: s.agent.id, monthlyLimitUsd: 10 },
      null,
    );

    const analytics = await getAgentAnalytics(await workspaceScope(s.workspaceId), 1);
    const [whole, scout] = await listBudgets(s.workspaceId);

    expect(analytics.totals.cost).toBeGreaterThan(3);
    expect(whole!.spent).toBeCloseTo(analytics.totals.cost!, 10);
    const agentCost = analytics.agents.find((row) => row.agentId === s.agent.id)!.cost!;
    expect(scout).toMatchObject({ scope: 'agent', name: 'Scout', monthlyLimitUsd: 10 });
    expect(scout!.spent).toBeCloseTo(agentCost, 10);
  });

  it('leaves the calls of another month out', async () => {
    const s = await setup();
    const lastMonth = new Date(monthOf().start.getTime() - 1000);
    await seedCall(
      { teamId: s.teamId, projectId: s.projectId, agentId: s.agent.id },
      DOLLAR,
      lastMonth,
    );
    await createBudget(s.workspaceId, { scope: 'workspace', monthlyLimitUsd: 1 }, null);

    expect((await listBudgets(s.workspaceId))[0]!.spent).toBe(0);
    const previous = monthOf(lastMonth.toISOString().slice(0, 7));
    expect((await listBudgets(s.workspaceId, previous))[0]!.spent).toBeCloseTo(1.002, 6);
    expect((await apiTask(s)).status).toBe(202);
  });

  it('counts a call in the month it was made, not the month its run started', async () => {
    const s = await setup();
    await seedCall(
      { teamId: s.teamId, projectId: s.projectId, agentId: s.agent.id },
      DOLLAR,
      new Date('2025-10-31T23:58:00Z'),
      new Date('2025-11-01T00:01:00Z'),
    );
    await createBudget(s.workspaceId, { scope: 'workspace', monthlyLimitUsd: 1 }, null);

    const [november] = await listBudgets(s.workspaceId, monthOf('2025-11'));
    const [october] = await listBudgets(s.workspaceId, monthOf('2025-10'));
    expect(november!.spent).toBeCloseTo(1.002, 6);
    expect(october!.spent).toBe(0);
  });

  for (const scope of ['workspace', 'team', 'agent'] as const) {
    it(`refuses a run, a chat and an API task when the ${scope} budget is used up`, async () => {
      const s = await setup();
      await seedCall({ teamId: s.teamId, projectId: s.projectId, agentId: s.agent.id }, DOLLAR);
      await createBudget(
        s.workspaceId,
        {
          scope,
          ...(scope === 'team' ? { teamId: s.teamId } : {}),
          ...(scope === 'agent' ? { agentId: s.agent.id } : {}),
          monthlyLimitUsd: 1,
        },
        null,
      );
      const name = { workspace: s.workspaceName, team: s.teamName, agent: 'Scout' }[scope];
      const reason = `The AI budget of ${scope} ${name} for ${monthName()} is used up (USD 1.00 of 1.00).`;

      const task = await apiTask(s);
      expect(task.status).toBe(403);
      expect(task.error?.value).toMatchObject({ error: reason, code: 'run_refused' });
      expect(await chat(s)).toEqual([{ type: 'error', message: reason }]);
      expect(await mentionRun(s)).toMatchObject({ status: 'failed', lastError: reason });
    });

    it(`lets work through under the ${scope} budget`, async () => {
      const s = await setup();
      await seedCall({ teamId: s.teamId, projectId: s.projectId, agentId: s.agent.id }, DOLLAR);
      await createBudget(
        s.workspaceId,
        {
          scope,
          ...(scope === 'team' ? { teamId: s.teamId } : {}),
          ...(scope === 'agent' ? { agentId: s.agent.id } : {}),
          monthlyLimitUsd: 1.5,
        },
        null,
      );

      expect((await apiTask(s)).status).toBe(202);
      expect(await chat(s)).not.toContainEqual(
        expect.objectContaining({ type: 'error', message: expect.stringContaining('AI budget') }),
      );
      expect(await mentionRun(s)).toMatchObject({ lastError: 'Agent has no model credential set' });
    });
  }

  it('ignores the budget of another agent of the team', async () => {
    const s = await setup();
    await seedCall({ teamId: s.teamId, projectId: s.projectId, agentId: s.other.id }, DOLLAR);
    await createBudget(
      s.workspaceId,
      { scope: 'agent', agentId: s.other.id, monthlyLimitUsd: 1 },
      null,
    );

    expect((await apiTask(s)).status).toBe(202);
  });

  it('leaves an external agent unaffected', async () => {
    const s = await setup();
    const external = (
      await createAgent(s.api, 'MKT', { name: 'Remote', username: 'remote', kind: 'external' })
    ).data!.agent;
    await seedCall({ teamId: s.teamId, projectId: s.projectId, agentId: s.agent.id }, DOLLAR);
    await createBudget(s.workspaceId, { scope: 'workspace', monthlyLimitUsd: 1 }, null);

    const res = await s.api
      .projects({ projectKey: 'MKT' })
      ['ai-agents']({ agentId: external.id })
      .run.post({ prompt: 'hi' });

    expect(res.status).toBe(202);
  });

  it("never applies another workspace's budget", async () => {
    const s = await setup();
    const stranger = await signUpTestUser({ name: 'Stranger' });
    const theirs = authedApi(stranger.cookie);
    await createProject(theirs, { key: 'OPS', name: 'Operations' });
    const theirTeam = await teamOf(theirs, 'OPS');
    const theirAgent = (
      await createAgent(theirs, 'OPS', { name: 'Other', username: 'other', kind: 'internal' })
    ).data!.agent;
    await seedCall(
      { teamId: theirTeam, projectId: await projectIdOf(theirs, 'OPS'), agentId: theirAgent.id },
      DOLLAR,
    );
    await createBudget(
      await ownWorkspaceId(theirs),
      { scope: 'workspace', monthlyLimitUsd: 1 },
      null,
    );

    expect((await apiTask(s)).status).toBe(202);
    const refused = await theirs
      .projects({ projectKey: 'OPS' })
      ['ai-agents']({ agentId: theirAgent.id })
      .run.post({ prompt: 'hi' });
    expect(refused.status).toBe(403);
  });
});
