import { beforeEach, describe, expect, it } from 'bun:test';
import { authedApi, type Api, createProject } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { getProjectById } from '#modules/projects/service';
import { searchIssues } from '#modules/issues/service';

// Modules: feature areas of a project. Issues join one or more through issue_module;
// status is stored, progress is derived from the member issues.

async function setup() {
  await signUpTestUser();
  const owner = await signUpTestUser();
  const api = authedApi(owner.cookie);
  await createProject(api, { key: 'MKT', name: 'Marketing' });
  const project = (await api.projects({ projectKey: 'MKT' }).get()).data!;
  const todoId = project.columns.find((c) => c.stateType === 'unstarted')!.id;
  const doneId = project.columns.find((c) => c.stateType === 'completed')!.id;
  return { api, owner, projectId: project.project.id, todoId, doneId };
}

const modules = (api: Api, projectKey = 'MKT') => api.projects({ projectKey }).modules;

function createIssue(api: Api, columnId: number, extra: Record<string, unknown> = {}) {
  return api.projects({ projectKey: 'MKT' }).issues.post({ columnId, title: 'Task', ...extra });
}

function day(offset: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

describe('modules', () => {
  beforeEach(resetDb);

  it('searches the list by title, case-insensitively, and keeps the % literal', async () => {
    const { api } = await setup();
    for (const title of ['Beta launch', 'Alpha', '100% done', 'beta fix'])
      await modules(api).post({ name: title });

    const beta = await modules(api).get({ query: { search: 'BETA' } });
    expect(beta.data!.map((m) => m.name)).toEqual(['Beta launch', 'beta fix']);
    const literal = await modules(api).get({ query: { search: '%' } });
    expect(literal.data!.map((m) => m.name)).toEqual(['100% done']);
    expect((await modules(api).get({ query: { search: '  ' } })).data).toHaveLength(4);
  });

  it('caps a search at 20 results', async () => {
    const { api } = await setup();
    for (let i = 0; i < 22; i++) await modules(api).post({ name: `Step ${i}` });
    expect((await modules(api).get({ query: { search: 'step' } })).data).toHaveLength(20);
    expect((await modules(api).get()).data).toHaveLength(22);
  });

  it('creates, lists in position order, gets, updates and deletes a module', async () => {
    const { api, owner } = await setup();
    const first = await modules(api).post({
      name: 'Checkout',
      description: 'Payment flow',
      status: 'in_progress',
      leadUserId: owner.userId,
      startDate: day(0),
      targetDate: day(30),
    });
    const second = await modules(api).post({ name: 'Search' });
    expect(first.status).toBe(201);
    expect(first.data).toMatchObject({
      name: 'Checkout',
      description: 'Payment flow',
      status: 'in_progress',
      leadUserId: owner.userId,
      startDate: new Date(day(0)),
      targetDate: new Date(day(30)),
      progress: { total: 0, completed: 0, canceled: 0 },
    });
    expect(second.data).toMatchObject({ status: 'planned', leadUserId: null });
    expect(second.data!.position).toBeGreaterThan(first.data!.position);

    expect((await modules(api).get()).data!.map((m) => m.name)).toEqual(['Checkout', 'Search']);

    const id = first.data!.id;
    const patched = await api
      .modules({ moduleId: id })
      .patch({ name: 'Checkout 2', status: 'paused', leadUserId: null, targetDate: null });
    expect(patched.data).toMatchObject({
      name: 'Checkout 2',
      status: 'paused',
      leadUserId: null,
      targetDate: null,
    });
    expect((await api.modules({ moduleId: id }).get()).data!.name).toBe('Checkout 2');

    await api.modules({ moduleId: id }).patch({ position: second.data!.position + 1 });
    expect((await modules(api).get()).data!.map((m) => m.name)).toEqual(['Search', 'Checkout 2']);

    const options = (await modules(api).options.get()).data!;
    expect(options).toEqual([
      { id: second.data!.id, name: 'Search', status: 'planned' },
      { id, name: 'Checkout 2', status: 'paused' },
    ]);

    expect((await api.modules({ moduleId: id }).delete()).status).toBe(204);
    expect((await api.modules({ moduleId: id }).get()).status).toBe(404);
  });

  it('rejects a duplicate name (409), a bad status (400) and dates out of order (400)', async () => {
    const { api } = await setup();
    const first = await modules(api).post({ name: 'Checkout' });
    const other = await modules(api).post({ name: 'Search' });
    expect((await modules(api).post({ name: 'Checkout' })).status).toBe(409);
    expect(
      (await api.modules({ moduleId: other.data!.id }).patch({ name: 'Checkout' })).status,
    ).toBe(409);
    expect((await modules(api).post({ name: '' })).status).toBe(400);
    expect((await modules(api).post({ name: 'A', status: 'done' as never })).status).toBe(400);
    expect(
      (await modules(api).post({ name: 'B', startDate: day(5), targetDate: day(1) })).status,
    ).toBe(400);
    expect(
      (await modules(api).post({ name: 'C', startDate: day(5), targetDate: day(5) })).status,
    ).toBe(201);

    await api
      .modules({ moduleId: first.data!.id })
      .patch({ startDate: day(2), targetDate: day(9) });
    const early = await api.modules({ moduleId: first.data!.id }).patch({ targetDate: day(1) });
    expect(early.status).toBe(400);
  });

  it('refuses a lead who is not a project member (400)', async () => {
    const { api } = await setup();
    const stranger = await signUpTestUser();
    const created = await modules(api).post({ name: 'Checkout', leadUserId: stranger.userId });
    expect(created.status).toBe(400);
    const ok = (await modules(api).post({ name: 'Search' })).data!;
    const patched = await api.modules({ moduleId: ok.id }).patch({ leadUserId: stranger.userId });
    expect(patched.status).toBe(400);
  });

  it('adds and removes issues; an issue can be in two modules; the issue lists moduleIds', async () => {
    const { api, todoId } = await setup();
    const a = (await modules(api).post({ name: 'Checkout' })).data!;
    const b = (await modules(api).post({ name: 'Search' })).data!;
    const one = (await createIssue(api, todoId)).data!;
    const two = (await createIssue(api, todoId)).data!;
    expect(one.moduleIds).toEqual([]);

    const added = await api.modules({ moduleId: a.id }).issues.post({ issueIds: [one.id, two.id] });
    expect(added.data).toEqual({ added: 2 });
    const again = await api.modules({ moduleId: a.id }).issues.post({ issueIds: [one.id] });
    expect(again.data).toEqual({ added: 0 });
    await api.modules({ moduleId: b.id }).issues.post({ issueIds: [one.id] });

    expect((await api.issues({ issueId: one.id }).get()).data!.moduleIds).toEqual(
      [a.id, b.id].sort((x, y) => x - y),
    );
    expect((await api.issues({ issueId: one.id }).get()).data!.modules).toEqual(
      [a, b].sort((x, y) => x.id - y.id).map((m) => ({ id: m.id, name: m.name })),
    );
    expect((await api.issues({ issueId: two.id }).get()).data!.moduleIds).toEqual([a.id]);
    expect((await modules(api).get()).data!.find((m) => m.id === a.id)!.progress.total).toBe(2);

    const removed = await api.modules({ moduleId: a.id }).issues({ issueId: one.id }).delete();
    expect(removed.status).toBe(204);
    expect((await api.issues({ issueId: one.id }).get()).data!.moduleIds).toEqual([b.id]);
    expect(
      (await api.modules({ moduleId: a.id }).issues({ issueId: one.id }).delete()).status,
    ).toBe(204);

    const empty = await api.modules({ moduleId: a.id }).issues.post({ issueIds: [] });
    expect(empty.status).toBe(400);
  });

  it('sets modules on create and replaces them on update, recording the change', async () => {
    const { api, todoId } = await setup();
    const a = (await modules(api).post({ name: 'Checkout' })).data!;
    const b = (await modules(api).post({ name: 'Search' })).data!;
    const issue = (await createIssue(api, todoId, { moduleIds: [a.id] })).data!;
    expect(issue.moduleIds).toEqual([a.id]);

    const swapped = await api.issues({ issueId: issue.id }).patch({ moduleIds: [b.id] });
    expect(swapped.data!.moduleIds).toEqual([b.id]);
    expect((await api.issues({ issueId: issue.id }).get()).data!.moduleIds).toEqual([b.id]);

    const feed = await api.issues({ issueId: issue.id }).feed.get({ query: {} });
    const entry = feed.data!.items.find((i) => i.kind === 'activity' && i.action === 'modules');
    expect(entry).toMatchObject({
      payload: { from: { value: 'Checkout' }, to: { value: 'Search' } },
    });

    const cleared = await api.issues({ issueId: issue.id }).patch({ moduleIds: [] });
    expect(cleared.data!.moduleIds).toEqual([]);
  });

  it('refuses an issue or a module of another project (400)', async () => {
    const { api, todoId } = await setup();
    await createProject(api, { key: 'OPS', name: 'Operations' });
    const opsColumns = (await api.projects({ projectKey: 'OPS' }).get()).data!.columns;
    const foreignIssue = (
      await api
        .projects({ projectKey: 'OPS' })
        .issues.post({ columnId: opsColumns[0]!.id, title: 'Ops task' })
    ).data!;
    const foreign = (await modules(api, 'OPS').post({ name: 'Foreign' })).data!;
    const mine = (await modules(api).post({ name: 'Checkout' })).data!;
    const issue = (await createIssue(api, todoId)).data!;

    const wrongIssue = await api
      .modules({ moduleId: mine.id })
      .issues.post({ issueIds: [issue.id, foreignIssue.id] });
    expect(wrongIssue.status).toBe(400);
    expect((await api.issues({ issueId: issue.id }).get()).data!.moduleIds).toEqual([]);

    expect((await createIssue(api, todoId, { moduleIds: [foreign.id] })).status).toBe(400);
    const updated = await api.issues({ issueId: issue.id }).patch({ moduleIds: [foreign.id] });
    expect(updated.status).toBe(400);
  });

  it('leaves the modules unchanged when another field of the same patch is refused', async () => {
    const { api, todoId } = await setup();
    await createProject(api, { key: 'OPS', name: 'Operations' });
    const foreign = (
      await api.projects({ projectKey: 'OPS' }).milestones.post({ title: 'Foreign' })
    ).data!;
    const a = (await modules(api).post({ name: 'Checkout' })).data!;
    const b = (await modules(api).post({ name: 'Search' })).data!;
    const issue = (await createIssue(api, todoId, { moduleIds: [a.id] })).data!;

    const res = await api
      .issues({ issueId: issue.id })
      .patch({ moduleIds: [b.id], milestoneId: foreign.id });
    expect(res.status).toBe(400);
    expect((await api.issues({ issueId: issue.id }).get()).data!.moduleIds).toEqual([a.id]);
  });

  it('progress counts like milestones: completed issues count, archived unfinished do not', async () => {
    const { api, todoId, doneId } = await setup();
    const m = (await modules(api).post({ name: 'Checkout' })).data!;
    const a = (await createIssue(api, todoId, { moduleIds: [m.id] })).data!;
    const b = (await createIssue(api, todoId, { moduleIds: [m.id] })).data!;
    const c = (await createIssue(api, todoId, { moduleIds: [m.id] })).data!;
    await api.issues({ issueId: a.id }).patch({ columnId: doneId });
    await api.issues({ issueId: c.id }).archive.post();

    const read = async () => (await api.modules({ moduleId: m.id }).get()).data!;
    expect((await read()).progress).toEqual({ total: 2, completed: 1, canceled: 0 });
    await api.issues({ issueId: b.id }).patch({ columnId: doneId });
    expect((await read()).progress).toEqual({ total: 2, completed: 2, canceled: 0 });
  });

  it('filters the issue list by moduleId; null means in no module', async () => {
    const { api, todoId, projectId } = await setup();
    const a = (await modules(api).post({ name: 'Checkout' })).data!;
    const b = (await modules(api).post({ name: 'Search' })).data!;
    const inA = (await createIssue(api, todoId, { moduleIds: [a.id] })).data!;
    const plain = (await createIssue(api, todoId)).data!;

    const listed = async (moduleId: number) =>
      (await api.projects({ projectKey: 'MKT' }).issues.get({ query: { moduleId } })).data!;
    expect((await listed(a.id)).map((i) => i.id)).toEqual([inA.id]);
    expect((await listed(a.id))[0]!.moduleIds).toEqual([a.id]);
    expect(await listed(b.id)).toEqual([]);

    const project = (await getProjectById(projectId))!;
    const none = await searchIssues(project, { moduleId: null });
    expect(none.map((i) => i.id)).toEqual([plain.id]);
  });

  it('deleting a module keeps its issues and empties their moduleIds', async () => {
    const { api, todoId } = await setup();
    const a = (await modules(api).post({ name: 'Checkout' })).data!;
    const b = (await modules(api).post({ name: 'Search' })).data!;
    const issue = (await createIssue(api, todoId, { moduleIds: [a.id, b.id] })).data!;
    await api.modules({ moduleId: a.id }).delete();
    const read = (await api.issues({ issueId: issue.id }).get()).data!;
    expect(read.moduleIds).toEqual([b.id]);
    await api.modules({ moduleId: b.id }).delete();
    expect((await api.issues({ issueId: issue.id }).get()).data!.moduleIds).toEqual([]);
  });

  it('an issue moved to another project leaves its modules', async () => {
    const { api, todoId } = await setup();
    await createProject(api, { key: 'OPS', name: 'Operations' });
    const m = (await modules(api).post({ name: 'Checkout' })).data!;
    const issue = (await createIssue(api, todoId, { moduleIds: [m.id] })).data!;
    const target = (await api.projects({ projectKey: 'OPS' }).get()).data!.project;
    const moved = await api.issues({ issueId: issue.id }).move.post({ projectId: target.id });
    expect(moved.status).toBe(200);
    expect(moved.data!.moduleIds).toEqual([]);
    expect((await api.modules({ moduleId: m.id }).get()).data!.progress.total).toBe(0);
  });

  it('a non-member gets 403; GET /modules lists only readable projects', async () => {
    const { api } = await setup();
    const m = (await modules(api).post({ name: 'Checkout' })).data!;
    const stranger = authedApi((await signUpTestUser()).cookie);

    expect((await modules(stranger).get()).status).toBe(403);
    expect((await modules(stranger).post({ name: 'X' })).status).toBe(403);
    expect((await stranger.modules({ moduleId: m.id }).get()).status).toBe(403);
    expect((await stranger.modules({ moduleId: m.id }).issues.post({ issueIds: [1] })).status).toBe(
      403,
    );
    expect((await stranger.modules.get()).data).toEqual([]);

    const all = await api.modules.get();
    expect(all.data).toHaveLength(1);
    expect(all.data![0]).toMatchObject({
      name: 'Checkout',
      projectKey: 'MKT',
      projectName: 'Marketing',
      projectRef: expect.stringMatching(/\.MKT$/),
    });
  });
});
