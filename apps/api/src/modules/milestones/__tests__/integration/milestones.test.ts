import { beforeEach, describe, expect, it } from 'bun:test';
import { authedApi, type Api, createProject } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';

// Milestones: dated checkpoints of a project. Issues link to one through
// issue.milestoneId; status and progress are derived from the linked issues.

async function setup() {
  await signUpTestUser();
  const owner = await signUpTestUser();
  const api = authedApi(owner.cookie);
  await createProject(api, { key: 'MKT', name: 'Marketing' });
  const columns = (await api.projects({ projectKey: 'MKT' }).get()).data!.columns;
  const todoId = columns.find((c) => c.stateType === 'unstarted')!.id;
  const doneId = columns.find((c) => c.stateType === 'completed')!.id;
  return { api, todoId, doneId };
}

const milestones = (api: Api, projectKey = 'MKT') => api.projects({ projectKey }).milestones;

function createIssue(api: Api, columnId: number, extra: Record<string, unknown> = {}) {
  return api.projects({ projectKey: 'MKT' }).issues.post({ columnId, title: 'Task', ...extra });
}

function day(offset: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

describe('milestones', () => {
  beforeEach(resetDb);

  it('searches the list by title, case-insensitively, and keeps the % literal', async () => {
    const { api } = await setup();
    for (const title of ['Beta launch', 'Alpha', '100% done', 'beta fix'])
      await milestones(api).post({ title });

    const beta = await milestones(api).get({ query: { search: 'BETA' } });
    expect(beta.data!.map((m) => m.title)).toEqual(['Beta launch', 'beta fix']);
    const literal = await milestones(api).get({ query: { search: '%' } });
    expect(literal.data!.map((m) => m.title)).toEqual(['100% done']);
    expect((await milestones(api).get({ query: { search: '  ' } })).data).toHaveLength(4);
  });

  it('caps a search at 20 results', async () => {
    const { api } = await setup();
    for (let i = 0; i < 22; i++) await milestones(api).post({ title: `Step ${i}` });
    expect((await milestones(api).get({ query: { search: 'step' } })).data).toHaveLength(20);
    expect((await milestones(api).get()).data).toHaveLength(22);
  });

  it('creates, lists in position order, gets, updates and deletes a milestone', async () => {
    const { api } = await setup();
    const first = await milestones(api).post({ title: 'Alpha', description: 'First cut' });
    const second = await milestones(api).post({ title: 'Beta' });
    expect(first.status).toBe(201);
    expect(second.data!.position).toBeGreaterThan(first.data!.position);

    const list = await milestones(api).get();
    expect(list.data!.map((m) => m.title)).toEqual(['Alpha', 'Beta']);
    expect(list.data![0]).toMatchObject({
      description: 'First cut',
      targetDate: null,
      status: 'upcoming',
      progress: { total: 0, completed: 0, canceled: 0 },
    });

    const id = first.data!.id;
    const patched = await api.milestones({ milestoneId: id }).patch({
      title: 'Alpha 2',
      targetDate: day(30),
    });
    expect(patched.data).toMatchObject({ title: 'Alpha 2', targetDate: new Date(day(30)) });
    expect((await api.milestones({ milestoneId: id }).get()).data!.title).toBe('Alpha 2');

    const reordered = await api
      .milestones({ milestoneId: id })
      .patch({ position: second.data!.position + 1 });
    expect(reordered.status).toBe(200);
    expect((await milestones(api).get()).data!.map((m) => m.title)).toEqual(['Beta', 'Alpha 2']);

    const options = (await milestones(api).options.get()).data!;
    expect(options.map((o) => [o.id, o.title])).toEqual([
      [second.data!.id, 'Beta'],
      [id, 'Alpha 2'],
    ]);
    expect(options[0]!.targetDate).toBeNull();

    expect((await api.milestones({ milestoneId: id }).delete()).status).toBe(204);
    expect((await api.milestones({ milestoneId: id }).get()).status).toBe(404);
  });

  it('rejects an empty title (400) and an invalid targetDate (400)', async () => {
    const { api } = await setup();
    expect((await milestones(api).post({ title: '' })).status).toBe(400);
    expect((await milestones(api).post({ title: 'A', targetDate: 'soon' })).status).toBe(400);
  });

  it('an issue takes a milestone of its project and shows it', async () => {
    const { api, todoId } = await setup();
    const m = (await milestones(api).post({ title: 'Alpha' })).data!;
    const other = (await milestones(api).post({ title: 'Beta' })).data!;
    const issue = (await createIssue(api, todoId, { milestoneId: m.id })).data!;
    const plain = (await createIssue(api, todoId)).data!;

    expect(issue.milestoneId).toBe(m.id);
    const read = (await api.issues({ issueId: issue.id }).get()).data!;
    expect(read.milestoneId).toBe(m.id);
    expect(read.milestone).toMatchObject({ id: m.id, title: 'Alpha', targetDate: null });
    expect(plain.milestoneId).toBeNull();
    expect(plain.milestone).toBeNull();

    const listed = async (milestoneId: number) =>
      (await api.projects({ projectKey: 'MKT' }).issues.get({ query: { milestoneId } })).data!;
    expect((await listed(m.id)).map((i) => i.id)).toEqual([issue.id]);
    expect(await listed(other.id)).toEqual([]);
    expect((await listed(m.id))[0]!.milestoneId).toBe(m.id);

    const cleared = await api.issues({ issueId: issue.id }).patch({ milestoneId: null });
    expect(cleared.data!.milestoneId).toBeNull();
  });

  it('refuses a milestone of another project (400)', async () => {
    const { api, todoId } = await setup();
    await createProject(api, { key: 'OPS', name: 'Operations' });
    const foreign = (await milestones(api, 'OPS').post({ title: 'Foreign' })).data!;
    const issue = (await createIssue(api, todoId)).data!;

    expect((await createIssue(api, todoId, { milestoneId: foreign.id })).status).toBe(400);
    expect(
      (await api.issues({ issueId: issue.id }).patch({ milestoneId: foreign.id })).status,
    ).toBe(400);
    const bulk = await api
      .projects({ projectKey: 'MKT' })
      .issues.bulk.patch({ ids: [issue.id], patch: { milestoneId: foreign.id } });
    expect(bulk.status).toBe(400);
  });

  it('progress counts completed issues and leaves out archived unfinished ones', async () => {
    const { api, todoId, doneId } = await setup();
    const m = (await milestones(api).post({ title: 'Alpha' })).data!;
    const a = (await createIssue(api, todoId, { milestoneId: m.id })).data!;
    const b = (await createIssue(api, todoId, { milestoneId: m.id })).data!;
    const c = (await createIssue(api, todoId, { milestoneId: m.id })).data!;
    await api.issues({ issueId: a.id }).patch({ columnId: doneId });
    await api.issues({ issueId: c.id }).archive.post();

    const read = async () => (await api.milestones({ milestoneId: m.id }).get()).data!;
    expect(await read()).toMatchObject({
      progress: { total: 2, completed: 1, canceled: 0 },
      status: 'upcoming',
    });

    await api.issues({ issueId: b.id }).patch({ columnId: doneId });
    expect(await read()).toMatchObject({
      progress: { total: 2, completed: 2 },
      status: 'completed',
    });
  });

  it('status is overdue when targetDate is past and work remains', async () => {
    const { api, todoId } = await setup();
    const m = (await milestones(api).post({ title: 'Late', targetDate: day(-3) })).data!;
    expect(m.status).toBe('overdue');
    await createIssue(api, todoId, { milestoneId: m.id });
    expect((await api.milestones({ milestoneId: m.id }).get()).data!.status).toBe('overdue');
  });

  it('health compares progress with the time since the milestone was created', async () => {
    const { api, todoId, doneId } = await setup();
    const empty = (await milestones(api).post({ title: 'Empty', targetDate: day(30) })).data!;
    expect(empty.health).toBeNull();

    const fine = (await milestones(api).post({ title: 'Fine', targetDate: day(30) })).data!;
    await createIssue(api, doneId, { milestoneId: fine.id });
    await createIssue(api, todoId, { milestoneId: fine.id });
    expect((await api.milestones({ milestoneId: fine.id }).get()).data!.health).toBe('on_track');

    const late = (await milestones(api).post({ title: 'Late', targetDate: day(-1) })).data!;
    await createIssue(api, todoId, { milestoneId: late.id });
    const listed = (await milestones(api).get()).data!;
    expect(listed.find((m) => m.id === late.id)!.health).toBe('off_track');
    expect(listed.find((m) => m.id === late.id)!.status).toBe('overdue');
  });

  it('deleting a milestone keeps its issues', async () => {
    const { api, todoId } = await setup();
    const m = (await milestones(api).post({ title: 'Alpha' })).data!;
    const issue = (await createIssue(api, todoId, { milestoneId: m.id })).data!;
    await api.milestones({ milestoneId: m.id }).delete();
    expect((await api.issues({ issueId: issue.id }).get()).data!.milestoneId).toBeNull();
  });

  it('records a milestone change in the issue activity', async () => {
    const { api, todoId } = await setup();
    const m = (await milestones(api).post({ title: 'Alpha' })).data!;
    const issue = (await createIssue(api, todoId)).data!;
    await api.issues({ issueId: issue.id }).patch({ milestoneId: m.id });

    const feed = await api.issues({ issueId: issue.id }).feed.get({ query: {} });
    const entry = feed.data!.items.find((i) => i.kind === 'activity' && i.action === 'milestone');
    expect(entry).toMatchObject({ payload: { to: { value: 'Alpha', id: m.id } } });
  });

  it('a non-member gets 403; GET /milestones lists only readable projects', async () => {
    const { api } = await setup();
    await milestones(api).post({ title: 'Alpha' });
    const m = (await milestones(api).get()).data![0]!;
    const stranger = authedApi((await signUpTestUser()).cookie);

    expect((await milestones(stranger).get()).status).toBe(403);
    expect((await milestones(stranger).post({ title: 'X' })).status).toBe(403);
    expect((await stranger.milestones({ milestoneId: m.id }).get()).status).toBe(403);
    expect((await stranger.milestones.get()).data).toEqual([]);

    const all = await api.milestones.get();
    expect(all.data).toHaveLength(1);
    expect(all.data![0]).toMatchObject({
      title: 'Alpha',
      projectKey: 'MKT',
      projectName: 'Marketing',
      projectRef: expect.stringMatching(/\.MKT$/),
    });
  });
});
