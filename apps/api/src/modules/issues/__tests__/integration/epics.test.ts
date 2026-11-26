import { beforeEach, describe, expect, it } from 'bun:test';
import { authedApi, type Api, createProject } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';

// An epic is an issue whose type has isEpic. The list carries the progress of the
// epic's direct subtasks.

async function setup() {
  await signUpTestUser();
  const owner = await signUpTestUser();
  const api = authedApi(owner.cookie);
  await createProject(api, { key: 'MKT', name: 'Marketing' });
  const columns = (await api.projects({ projectKey: 'MKT' }).get()).data!.columns;
  const todoId = columns.find((c) => c.stateType === 'unstarted')!.id;
  const doneId = columns.find((c) => c.stateType === 'completed')!.id;
  const epicType = (
    await api.projects({ projectKey: 'MKT' })['issue-types'].post({ name: 'Epic', isEpic: true })
  ).data!;
  return { api, todoId, doneId, epicType };
}

function createIssue(api: Api, columnId: number, extra: Record<string, unknown> = {}) {
  return api.projects({ projectKey: 'MKT' }).issues.post({ columnId, title: 'Task', ...extra });
}

const listEpics = (api: Api) => api.projects({ projectKey: 'MKT' }).epics.get();

describe('epics', () => {
  beforeEach(resetDb);

  it('an issue type can be marked as an epic and read back', async () => {
    const { api, epicType } = await setup();
    expect(epicType.isEpic).toBe(true);

    const view = await api.projects({ projectKey: 'MKT' }).get();
    expect(view.data!.issueTypes.find((t) => t.id === epicType.id)?.isEpic).toBe(true);
    expect(view.data!.issueTypes.find((t) => t.name === 'Task')?.isEpic).toBe(false);

    const patched = await api
      .projects({ projectKey: 'MKT' })
      ['issue-types']({ typeId: epicType.id })
      .patch({ isEpic: false });
    expect(patched.data!.isEpic).toBe(false);
  });

  it('list_epics returns epic issues with child progress', async () => {
    const { api, todoId, doneId, epicType } = await setup();
    const epic = (await createIssue(api, todoId, { title: 'Launch', typeId: epicType.id })).data!;
    await createIssue(api, doneId, { parentId: epic.id });
    await createIssue(api, todoId, { parentId: epic.id });
    await createIssue(api, todoId, { parentId: epic.id });

    const res = await listEpics(api);
    expect(res.status).toBe(200);
    expect(res.data).toHaveLength(1);
    expect(res.data![0]).toMatchObject({
      id: epic.id,
      sequenceNumber: epic.sequenceNumber,
      identifier: `MKT-${epic.sequenceNumber}`,
      title: 'Launch',
      typeId: epicType.id,
      columnId: todoId,
      archived: false,
      progress: { total: 3, completed: 1, canceled: 0 },
    });
  });

  it('a plain issue is not listed', async () => {
    const { api, todoId, epicType } = await setup();
    await createIssue(api, todoId);
    const epic = (await createIssue(api, todoId, { typeId: epicType.id })).data!;
    expect((await listEpics(api)).data!.map((e) => e.id)).toEqual([epic.id]);
  });

  it('archived epic is not listed', async () => {
    const { api, todoId, epicType } = await setup();
    const epic = (await createIssue(api, todoId, { typeId: epicType.id })).data!;
    await api.issues({ issueId: epic.id }).archive.post();
    expect((await listEpics(api)).data).toEqual([]);
  });

  it('an epic with no subtasks has zero progress', async () => {
    const { api, todoId, epicType } = await setup();
    await createIssue(api, todoId, { typeId: epicType.id });
    expect((await listEpics(api)).data![0].progress).toEqual({
      total: 0,
      completed: 0,
      canceled: 0,
    });
  });
});
