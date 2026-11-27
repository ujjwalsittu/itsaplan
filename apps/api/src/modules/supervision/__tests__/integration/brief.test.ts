import { beforeEach, describe, expect, it } from 'bun:test';
import { briefVisit, db, issueStatus } from '@repo/db';
import { eq } from 'drizzle-orm';
import { authedApi, type Api, createProject, ownWorkspaceId } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { createAgent } from '#tests/helpers/agents';
import { resetDb } from '#tests/helpers/db';
import { briefFor } from '../../brief';
import { summarize, summaryInput } from '../../brief-summary';

const DAY = 86_400_000;
const day = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);

async function setup() {
  await signUpTestUser();
  const owner = await signUpTestUser();
  const api = authedApi(owner.cookie);
  await createProject(api, { key: 'MKT', name: 'Marketing' });
  await createProject(api, { key: 'OPS', name: 'Operations' });
  const viewer = await signUpTestUser();
  const asViewer = authedApi(viewer.cookie);
  const invite = await api
    .projects({ projectKey: 'MKT' })
    .invites.post({ email: viewer.email, role: 'member' });
  await asViewer.invites({ token: invite.data!.token }).accept.post();
  // A team member joins a second project of the team directly.
  const join = (key: string) =>
    api.projects({ projectKey: key }).members.post({ userId: viewer.userId, role: 'member' });
  const column = async (key: string, stateType: string) =>
    (await api.projects({ projectKey: key }).get()).data!.columns.find(
      (c) => c.stateType === stateType,
    )!.id;
  const make = async (
    title: string,
    opts: {
      key?: string;
      stateType?: string;
      assigneeUserId?: string;
      dueDate?: string;
      milestoneId?: number;
    } = {},
  ) => {
    const { key = 'MKT', stateType = 'unstarted', ...rest } = opts;
    return (
      await api
        .projects({ projectKey: key })
        .issues.post({ columnId: await column(key, stateType), title, ...rest })
    ).data!;
  };
  const milestone = async (title: string, targetDate: string, key = 'MKT') =>
    (await api.projects({ projectKey: key }).milestones.post({ title, targetDate })).data!.id;
  return { api, owner, viewer, asViewer, join, column, make, milestone };
}

const brief = async (api: Api) => (await api.brief.get()).data!;

describe('brief', () => {
  beforeEach(resetDb);

  it('lists each issue that needs me once, overdue first, then by due date, undated last', async () => {
    const { api, viewer, asViewer, make, milestone } = await setup();
    const me = viewer.userId;
    const decided = await make('Decide', { assigneeUserId: me, dueDate: day(5) });
    await api
      .issues({ issueId: decided.id })
      .decisions.post({ askedUserId: me, question: 'Which way?' });
    const mentioned = await make('Mentioned');
    await api
      .issues({ issueId: mentioned.id })
      .patch({ description: `@${viewer.username} have a look` });
    const overdue = await make('Overdue', { assigneeUserId: me, dueDate: day(-1) });
    const byMilestone = await make('By milestone', {
      assigneeUserId: me,
      milestoneId: await milestone('Beta', day(2)),
    });
    const undated = await make('Undated', { assigneeUserId: me });
    await make('Finished', { assigneeUserId: me, stateType: 'completed' });
    const readMention = await make('Read mention');
    await api
      .issues({ issueId: readMention.id })
      .patch({ description: `@${viewer.username} again` });
    const inbox = (await asViewer.notifications.get({ query: { types: 'mentioned' } })).data!;
    const read = inbox.items.find((n) => n.issueId === readMention.id)!;
    await asViewer.notifications({ id: read.id }).read.post({ read: true });

    const rows = (await brief(asViewer)).needsMe;
    expect(rows.map((r) => [r.issue.id, r.why])).toEqual([
      [overdue.id, 'assigned'],
      [byMilestone.id, 'assigned'],
      [decided.id, 'decision'],
      [mentioned.id, 'mentioned'],
      [undated.id, 'assigned'],
    ]);
    expect(rows[0]).toMatchObject({ due: new Date(day(-1)), overdue: true, decisionId: null });
    expect(rows[1]).toMatchObject({ due: new Date(day(2)), overdue: false });
    expect(rows[2].decisionId).toBeNumber();
    expect(rows[4]).toMatchObject({ due: null, overdue: false });
  });

  it('starts the window a day back, at the last visit, or at most 7 days back', async () => {
    const { api, owner, make, column } = await setup();
    const at = new Date((await brief(api)).since).getTime();
    expect(Math.abs(at - (Date.now() - DAY))).toBeLessThan(60_000);

    const seen = await api.brief.seen.post();
    expect(seen.status).toBe(200);
    expect((await brief(api)).since).toEqual(seen.data!.lastSeenAt);

    await db
      .update(briefVisit)
      .set({ lastSeenAt: new Date(Date.now() - 30 * DAY) })
      .where(eq(briefVisit.userId, owner.userId));
    const capped = new Date((await brief(api)).since).getTime();
    expect(Math.abs(capped - (Date.now() - 7 * DAY))).toBeLessThan(60_000);

    const task = await make('Task');
    await api.issues({ issueId: task.id }).patch({ columnId: await column('MKT', 'completed') });
    expect((await brief(api)).done).toMatchObject([
      {
        projectKey: 'MKT',
        items: [{ issue: { id: task.id }, by: { id: owner.userId, isAgent: false } }],
      },
    ]);
  });

  it('lists issues finished after since, newest first, and drops reopened ones', async () => {
    const { api, make, column } = await setup();
    const done = await column('MKT', 'completed');
    const old = await make('Old');
    const first = await make('First');
    const second = await make('Second');
    const reopened = await make('Reopened');
    for (const i of [old, first, second, reopened])
      await api.issues({ issueId: i.id }).patch({ columnId: done });
    await api.issues({ issueId: reopened.id }).patch({ columnId: await column('MKT', 'started') });
    await db
      .update(issueStatus)
      .set({ enteredAt: new Date(Date.now() - 3 * DAY) })
      .where(eq(issueStatus.issueId, old.id));

    const groups = (await brief(api)).done;
    expect(groups).toHaveLength(1);
    expect(groups[0].items.map((i) => i.issue.id)).toEqual([second.id, first.id]);
  });

  it('lists milestones due within 7 days that still have open issues', async () => {
    const { viewer, asViewer, make, milestone } = await setup();
    const soon = await milestone('Soon', day(3));
    const late = await milestone('Late', day(10));
    const overdue = await milestone('Overdue', day(-5));
    const finished = await milestone('Finished', day(1));
    await make('Mine', { milestoneId: soon, assigneeUserId: viewer.userId });
    await make('Done', { milestoneId: soon, stateType: 'completed' });
    await make('Later', { milestoneId: late });
    await make('Behind', { milestoneId: overdue });
    await make('Closed', { milestoneId: finished, stateType: 'completed' });

    // Treaty revives the dates the schema types as strings.
    expect((await brief(asViewer)).milestonesDue as unknown).toEqual([
      {
        id: overdue,
        title: 'Overdue',
        projectId: expect.any(Number),
        projectKey: 'MKT',
        targetDate: new Date(day(-5)),
        open: 1,
        total: 1,
        assignedToMeOpen: 0,
      },
      {
        id: soon,
        title: 'Soon',
        projectId: expect.any(Number),
        projectKey: 'MKT',
        targetDate: new Date(day(3)),
        open: 1,
        total: 2,
        assignedToMeOpen: 1,
      },
    ]);
  });

  it('leaves out the milestones of a project that has the section off', async () => {
    const { api, viewer, asViewer, make, milestone } = await setup();
    const soon = await milestone('Soon', day(3));
    await make('Mine', { milestoneId: soon, assigneeUserId: viewer.userId });
    expect((await brief(asViewer)).milestonesDue).toHaveLength(1);

    await api.projects({ projectKey: 'MKT' }).settings.patch({ features: { milestones: false } });
    expect((await brief(asViewer)).milestonesDue).toEqual([]);
  });

  it('lists projects with open issues or an update in the last 30 days', async () => {
    const { api, make } = await setup();
    await make('Open');
    expect((await brief(api)).projects.map((p) => p.projectKey)).toEqual(['MKT']);

    await api.projects({ projectKey: 'OPS' }).updates.post({ health: 'at_risk', body: 'Slow' });
    expect((await brief(api)).projects).toMatchObject([
      { projectKey: 'MKT' },
      { projectKey: 'OPS', health: 'at_risk' },
    ]);
  });

  it('shows nothing of a project the reader can no longer read', async () => {
    const { api, viewer, asViewer, join, make, milestone, column } = await setup();
    await join('OPS');
    const me = viewer.userId;
    const secret = await make('Secret launch', {
      key: 'OPS',
      assigneeUserId: me,
      milestoneId: await milestone('Secret milestone', day(1), 'OPS'),
    });
    await api.issues({ issueId: secret.id }).patch({ description: `@${viewer.username} see this` });
    await api.issues({ issueId: secret.id }).decisions.post({ askedUserId: me, question: 'Go?' });
    await api.issues({ issueId: secret.id }).waiting.put({ waitingOnText: 'Legal' });
    const finished = await make('Secret done', { key: 'OPS' });
    await api
      .issues({ issueId: finished.id })
      .patch({ columnId: await column('OPS', 'completed') });
    await make('Visible', { assigneeUserId: me });
    expect(JSON.stringify(await brief(asViewer))).toContain('Secret launch');

    await api.projects({ projectKey: 'OPS' }).members({ userId: me }).delete();

    const result = await brief(asViewer);
    const text = JSON.stringify(result);
    expect(text).not.toContain('OPS');
    expect(text).not.toContain('Secret');
    expect(result.needsMe.map((r) => r.issue.title)).toEqual(['Visible']);
    expect(JSON.stringify(summaryInput(result))).not.toContain('Secret');
  });

  it('limits the brief to the project an agent run is bound to', async () => {
    const { owner, make } = await setup();
    const mine = await make('Mine', { assigneeUserId: owner.userId });
    await make('Elsewhere', { key: 'OPS', assigneeUserId: owner.userId });
    const bound = authedApi(owner.cookie, { 'x-agent-project': String(mine.projectId) });

    const result = await brief(bound);
    expect(result.needsMe.map((r) => r.issue.id)).toEqual([mine.id]);
    expect(result.projects.map((p) => p.projectKey)).toEqual(['MKT']);
  });
});

describe('brief summary', () => {
  beforeEach(resetDb);

  async function withAgent() {
    const s = await setup();
    const agentId = (
      await createAgent(s.api, 'MKT', { name: 'Writer', username: 'writer', kind: 'internal' })
    ).data!.agent.id;
    await s.api.account.preferences.patch({ briefSummaryAgentId: agentId });
    const task = await s.make('Task', { assigneeUserId: s.owner.userId });
    const readable = await briefFor(s.owner.userId, {
      projectIds: [task.projectId],
      now: new Date(),
    });
    return { ...s, agentId, task, readable };
  }

  const answer = (text: string) => {
    const calls: string[] = [];
    const generate = async (_writer: unknown, system: string, input: string) => {
      expect(system).toContain('identifiers');
      calls.push(input);
      return { text, usage: null };
    };
    return { calls, generate };
  };

  it('returns nulls when no agent is chosen', async () => {
    const { api } = await setup();

    const res = await api.brief.summary.get();

    expect(res.status).toBe(200);
    expect(res.data).toEqual({ text: null, itemIds: [], teamName: null });
  });

  it('returns nulls when the model call fails or answers nothing, and caches neither', async () => {
    const { owner, task, readable } = await withAgent();
    const none = { text: null, itemIds: [], teamName: null };
    const failing = async () => {
      throw new Error('model down');
    };
    expect(await summarize(owner.userId, readable, { generate: failing })).toEqual(none);
    const empty = answer('   ');
    expect(await summarize(owner.userId, readable, empty)).toEqual(none);

    const ok = answer(`Do ${task.identifier}.`);
    expect((await summarize(owner.userId, readable, ok)).text).toBe(`Do ${task.identifier}.`);
    expect(ok.calls).toHaveLength(1);
  });

  it('keeps the identifiers the brief holds and serves a repeat from the cache', async () => {
    const { owner, task, readable } = await withAgent();
    const { calls, generate } = answer(`Start with ${task.identifier}, then FOO-9.`);

    const first = await summarize(owner.userId, readable, { generate });
    expect(first).toMatchObject({
      text: `Start with ${task.identifier}, then FOO-9.`,
      itemIds: [task.identifier],
      teamName: expect.any(String),
    });
    expect(JSON.parse(calls[0]).needsMe[0]).toMatchObject({ id: task.identifier });

    const later = { ...readable, since: new Date(0).toISOString() };
    expect(await summarize(owner.userId, later, { generate })).toEqual(first);
    expect(calls).toHaveLength(1);
  });

  it('summarizes only the projects of the agent’s team', async () => {
    const { api, owner, task } = await withAgent();
    const other = (
      await api.teams.post({
        name: 'Other',
        slug: 'other',
        workspaceId: await ownWorkspaceId(api),
      })
    ).data!;
    const elsewhere = (
      await api.teams({ teamId: other.id }).projects.post({ key: 'FIN', name: 'Finance' })
    ).data!;
    const columns = (await api.projects({ projectKey: 'FIN' }).get()).data!.columns;
    await api.projects({ projectKey: 'FIN' }).issues.post({
      columnId: columns[0].id,
      title: 'Other team budget',
      assigneeUserId: owner.userId,
    });
    const full = await briefFor(owner.userId, {
      projectIds: [task.projectId, elsewhere.id],
      now: new Date(),
    });
    expect(JSON.stringify(full)).toContain('Other team budget');
    const { calls, generate } = answer('All quiet.');

    await summarize(owner.userId, full, { generate });

    expect(calls[0]).not.toContain('Other team budget');
    expect(calls[0]).not.toContain('FIN');
  });

  it('calls no model for a brief with nothing to summarize', async () => {
    const { owner, readable } = await withAgent();
    const empty = { ...readable, needsMe: [], blocked: [], done: [], milestonesDue: [] };
    const { calls, generate } = answer('Nothing.');

    expect(await summarize(owner.userId, empty, { generate })).toEqual({
      text: null,
      itemIds: [],
      teamName: null,
    });
    expect(calls).toHaveLength(0);
  });

  it('returns nulls once the agent leaves the reader’s projects', async () => {
    const { api, owner, agentId, readable } = await withAgent();
    const teamId = (await api.projects.get()).data!.find((p) => p.key === 'MKT')!.teamId;
    await api.teams({ teamId })['ai-agents']({ agentId }).projects.put({ projectIds: [] });
    const { calls, generate } = answer('Never written.');

    expect(await summarize(owner.userId, readable, { generate })).toMatchObject({ text: null });
    expect(calls).toHaveLength(0);
  });
});
