import { beforeEach, describe, expect, it } from 'bun:test';
import { db, issue, issueActivity, issueLink, issueWaiting, user as userTable } from '@repo/db';
import { eq } from 'drizzle-orm';
import { authedApi, type Api, createProject } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { issueRefs } from '../../service';

async function setup() {
  await signUpTestUser();
  const owner = await signUpTestUser();
  const api = authedApi(owner.cookie);
  await createProject(api, { key: 'MKT', name: 'Marketing' });
  await createProject(api, { key: 'OPS', name: 'Operations' });
  const column = async (key: string, stateType: string) =>
    (await api.projects({ projectKey: key }).get()).data!.columns.find(
      (c) => c.stateType === stateType,
    )!.id;
  const make = async (title: string, stateType = 'started', key = 'MKT') =>
    (
      await api
        .projects({ projectKey: key })
        .issues.post({ columnId: await column(key, stateType), title })
    ).data!;
  return { api, owner, make };
}

const blocked = async (api: Api) => (await api.blocked.get()).data!;

async function age(issueId: number, days: number) {
  const at = new Date(Date.now() - days * 86_400_000);
  await db.update(issueActivity).set({ createdAt: at }).where(eq(issueActivity.issueId, issueId));
  await db.update(issue).set({ createdAt: at }).where(eq(issue.id, issueId));
}

describe('blocked issues', () => {
  beforeEach(resetDb);

  it('lists at most 200 rows', async () => {
    const { api, owner, make } = await setup();
    const first = await make('Held 0', 'unstarted');
    const columnId = (await api.projects({ projectKey: 'MKT' }).get()).data!.columns.find(
      (c) => c.stateType === 'unstarted',
    )!.id;
    const ids = [first.id];
    for (let i = 1; i < 201; i++)
      ids.push(
        (await api.projects({ projectKey: 'MKT' }).issues.post({ columnId, title: `Held ${i}` }))
          .data!.id,
      );
    await db
      .insert(issueWaiting)
      .values(
        ids.map((issueId) => ({ issueId, createdByUserId: owner.userId, waitingOnText: 'x' })),
      );

    const rows = await blocked(api);
    expect(rows).toHaveLength(200);
    expect(rows[0].issue.id).toBe(first.id);
  });

  it('reads issue references for more ids than one query takes', async () => {
    const { make } = await setup();
    const one = await make('One');
    const ids = Array.from({ length: 70_000 }, (_, i) => one.id + 1 + i);

    const refs = await issueRefs([...ids, one.id]);
    expect([...refs.keys()]).toEqual([one.id]);
  });

  it('lists an issue held by an open blocker, with the blocker as detail', async () => {
    const { api, make } = await setup();
    const blocker = await make('Blocker');
    const held = await make('Held', 'unstarted');
    await api
      .issues({ issueId: blocker.id })
      .links.post({ targetIssueId: held.id, kind: 'blocks' });

    const rows = await blocked(api);
    expect(rows).toHaveLength(1);
    expect(rows[0].issue).toMatchObject({
      id: held.id,
      identifier: held.identifier,
      title: 'Held',
      projectKey: 'MKT',
      stateType: 'unstarted',
    });
    expect(rows[0].reasons).toMatchObject([
      { kind: 'blocked_by', detail: `${blocker.identifier} Blocker` },
    ]);
  });

  it('drops a blocker that is finished or archived', async () => {
    const { api, make } = await setup();
    const done = await make('Done', 'completed');
    const archived = await make('Archived');
    const held = await make('Held', 'unstarted');
    for (const blocker of [done, archived])
      await api
        .issues({ issueId: blocker.id })
        .links.post({ targetIssueId: held.id, kind: 'blocks' });
    await api.issues({ issueId: archived.id }).archive.post();

    expect(await blocked(api)).toEqual([]);
  });

  it('hides the text of a blocker in a project the caller cannot read', async () => {
    const { api, make } = await setup();
    const blocker = await make('Secret plan', 'started', 'OPS');
    const held = await make('Held', 'unstarted');
    // The API refuses a relation across projects, so the row is written directly.
    await db
      .insert(issueLink)
      .values({ sourceIssueId: blocker.id, targetIssueId: held.id, kind: 'blocks' });
    const viewer = await signUpTestUser();
    const invite = await api
      .projects({ projectKey: 'MKT' })
      .invites.post({ email: viewer.email, role: 'member' });
    const asViewer = authedApi(viewer.cookie);
    await asViewer.invites({ token: invite.data!.token }).accept.post();

    const rows = await blocked(asViewer);
    expect(rows).toHaveLength(1);
    expect(rows[0].reasons[0]).toMatchObject({ kind: 'blocked_by', detail: '', hidden: true });
    expect(JSON.stringify(rows)).not.toContain('Secret plan');
  });

  it('hides a readable blocker outside the project an agent run is bound to', async () => {
    const { api, owner, make } = await setup();
    const blocker = await make('Other project work', 'started', 'OPS');
    const held = await make('Held', 'unstarted');
    await db
      .insert(issueLink)
      .values({ sourceIssueId: blocker.id, targetIssueId: held.id, kind: 'blocks' });
    const bound = authedApi(owner.cookie, { 'x-agent-project': String(held.projectId) });

    const rows = await blocked(bound);
    expect(rows).toHaveLength(1);
    expect(rows[0].reasons[0]).toMatchObject({ kind: 'blocked_by', detail: '', hidden: true });
    expect((await blocked(api))[0].reasons[0].detail).toContain('Other project work');
  });

  it('names a removed person when the awaited user was deleted', async () => {
    const { api, make } = await setup();
    const member = await signUpTestUser();
    const invite = await api
      .projects({ projectKey: 'MKT' })
      .invites.post({ email: member.email, role: 'member' });
    await authedApi(member.cookie).invites({ token: invite.data!.token }).accept.post();
    const task = await make('Task');
    await api.issues({ issueId: task.id }).waiting.put({ waitingOnUserId: member.userId });
    await db.delete(userTable).where(eq(userTable.id, member.userId));

    expect((await blocked(api))[0].reasons[0]).toMatchObject({
      kind: 'waiting_on',
      detail: 'a removed person',
    });
    expect((await api.issues({ issueId: task.id }).waiting.get()).data).toMatchObject({
      waitingOnUserId: null,
      waitingOnName: null,
    });
  });

  it('leaves out issues of projects the caller cannot read', async () => {
    const { api, make } = await setup();
    const held = await make('Held', 'unstarted', 'OPS');
    await api.issues({ issueId: held.id }).waiting.put({ waitingOnText: 'Legal' });
    const stranger = authedApi((await signUpTestUser()).cookie);

    expect(await blocked(stranger)).toEqual([]);
    expect(await blocked(api)).toHaveLength(1);
  });

  it('includes an issue that waits on someone, with the person or text', async () => {
    const { api, owner, make } = await setup();
    const byText = await make('By text');
    const byUser = await make('By user');
    await api.issues({ issueId: byText.id }).waiting.put({ waitingOnText: 'Legal' });
    await api.issues({ issueId: byUser.id }).waiting.put({ waitingOnUserId: owner.userId });

    const rows = await blocked(api);
    const reason = (id: number) => rows.find((r) => r.issue.id === id)!.reasons[0];
    expect(reason(byText.id)).toMatchObject({ kind: 'waiting_on', detail: 'Legal' });
    expect(reason(byUser.id)).toMatchObject({ kind: 'waiting_on', detail: expect.any(String) });
    expect(reason(byUser.id).detail).not.toBe('');
  });

  it('drops the waiting reason once it is cleared', async () => {
    const { api, make } = await setup();
    const task = await make('Task');
    await api.issues({ issueId: task.id }).waiting.put({ waitingOnText: 'Legal' });
    await api.issues({ issueId: task.id }).waiting.delete();
    expect(await blocked(api)).toEqual([]);
  });

  it('marks a started issue without activity for 7 days stale, not a backlog one', async () => {
    const { api, make } = await setup();
    const started = await make('Started');
    const recent = await make('Recent');
    const backlog = await make('Backlog', 'backlog');
    await age(started.id, 8);
    await age(backlog.id, 30);
    await age(recent.id, 6);

    const rows = await blocked(api);
    expect(rows.map((r) => r.issue.id)).toEqual([started.id]);
    expect(rows[0].reasons).toMatchObject([{ kind: 'stale' }]);
  });

  it('counts a fresh comment as activity', async () => {
    const { api, make } = await setup();
    const task = await make('Task');
    await age(task.id, 10);
    await api.issues({ issueId: task.id }).comments.post({ body: 'Still on it' });
    expect(await blocked(api)).toEqual([]);
  });

  it('orders rows by project key then sequence', async () => {
    const { api, make } = await setup();
    const ops = await make('Ops', 'started', 'OPS');
    const second = await make('Second');
    const first = await make('First');
    for (const i of [ops, second, first])
      await api.issues({ issueId: i.id }).waiting.put({ waitingOnText: 'x' });

    expect((await blocked(api)).map((r) => r.issue.id)).toEqual([second.id, first.id, ops.id]);
  });
});
