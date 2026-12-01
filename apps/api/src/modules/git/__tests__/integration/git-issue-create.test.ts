import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { resetDb } from '#tests/helpers/db';
import {
  boardIssues,
  deliver,
  fakeGithub,
  issueEvent,
  mapLogin,
  opened,
  repository,
  setup,
  type Setup,
} from '../github-fake';

function createIssue(s: Setup, input: { title: string; labelIds?: number[]; columnId?: number }) {
  return s.asOwner.projects({ projectKey: 'MKT' }).issues.post({
    columnId: input.columnId ?? s.columns[0]!.id,
    title: input.title,
    description: 'Details',
    labelIds: input.labelIds,
    assigneeUserId: s.ownerId,
  });
}

describe('Repository issues for new issues', () => {
  const environment = { ...process.env };
  let fake: ReturnType<typeof fakeGithub>;

  beforeEach(async () => {
    await resetDb();
    process.env.NODE_ENV = 'development';
    fake = fakeGithub();
  });

  afterEach(() => {
    fake.stop();
    process.env.NODE_ENV = environment.NODE_ENV;
  });

  it('creates no second issue when the opening arrives before the link is stored', async () => {
    const s = await setup(fake);
    await repository(s).patch({ issueSync: 'two_way' });
    let delivery: Promise<unknown> | null = null;
    fake.control.onIssueCreated = (number) => {
      const echo = { number, title: 'Raced', body: 'Details', state: 'open' as const };
      delivery = deliver(
        s,
        'issues',
        issueEvent('opened', { ...echo, labels: [] }, { sender: 'octo' }),
      );
    };

    expect((await createIssue(s, { title: 'Raced' })).status).toBe(201);
    expect(await delivery).toMatchObject({ handled: 'ignored' });

    expect(await boardIssues(s.asOwner)).toHaveLength(1);
  });

  it("opens a GitHub issue for a new issue in the project's only two-way repository", async () => {
    const s = await setup(fake);
    const bug = (
      await s.asOwner.projects({ projectKey: 'MKT' }).labels.post({ name: 'Bug', color: '#f00' })
    ).data!;
    const done = s.columns.find((c) => c.stateType === 'completed')!;
    await repository(s).patch({
      issueSync: 'two_way',
      labelMappings: [{ externalName: 'bug', labelId: bug.id, typeId: null }],
    });
    await mapLogin(s, 'owner-gh', s.ownerId);

    const created = await createIssue(s, { title: 'Filed here', labelIds: [bug.id] });

    expect(created.status).toBe(201);
    expect(fake.createdIssues).toEqual([
      {
        number: 100,
        body: { title: 'Filed here', body: 'Details', labels: ['bug'], assignees: ['owner-gh'] },
      },
    ]);
    const detail = (await s.asOwner.issues({ issueId: created.data!.id }).get()).data!;
    expect(detail.repositoryIssue).toMatchObject({ repository: 'acme/site', number: 100 });

    // GitHub reports the issue it opened for the token's own login; it is already linked.
    const echo = { number: 100, title: 'Filed here', body: 'Details', state: 'open' as const };
    await deliver(
      s,
      'issues',
      issueEvent('opened', { ...echo, labels: ['bug'] }, { sender: 'octo' }),
    );
    expect(await boardIssues(s.asOwner)).toHaveLength(1);

    // The synced fields match: only a change is sent later.
    await s.asOwner.issues({ issueId: created.data!.id }).patch({ title: 'Renamed' });
    expect(fake.issueUpdates).toEqual([{ number: 100, body: { title: 'Renamed' } }]);

    await createIssue(s, { title: 'Already done', columnId: done.id });
    expect(fake.stateChanges).toEqual([{ number: 101, state: 'closed', reason: 'completed' }]);
  });

  it('opens no GitHub issue while createIssues is off or the sync is one-way', async () => {
    const s = await setup(fake);
    const updated = await repository(s).patch({ issueSync: 'two_way', createIssues: false });
    expect(updated.data).toMatchObject({ createIssues: false });
    await createIssue(s, { title: 'Off' });

    await repository(s).patch({ issueSync: 'one_way', createIssues: true });
    await createIssue(s, { title: 'One-way' });

    expect(fake.createdIssues).toEqual([]);
  });

  it('opens no GitHub issue while two repositories sync both ways', async () => {
    const s = await setup(fake);
    const second = await s.asOwner
      .projects({ projectKey: 'MKT' })
      .settings.git.connections({ connectionId: s.connectionId })
      .repositories.post({ externalIds: ['2'] });
    const docs = second.data!.repositories.find((r) => r.fullName === 'acme/docs')!;
    await repository(s).patch({ issueSync: 'two_way' });
    await s.asOwner
      .projects({ projectKey: 'MKT' })
      .settings.git.repositories({ repositoryId: docs.id })
      .patch({ issueSync: 'two_way', createIssues: false });

    await createIssue(s, { title: 'Ambiguous' });

    expect(fake.createdIssues).toEqual([]);
  });

  it('opens no GitHub issue for an issue the repository sync created or imported', async () => {
    const s = await setup(fake);
    await repository(s).patch({ issueSync: 'two_way' });
    await deliver(s, 'issues', issueEvent('opened', opened));
    fake.issues.push({ number: 8, title: 'Imported', body: '', state: 'open', labels: [] });
    await repository(s).issues.import.post({});

    expect(await boardIssues(s.asOwner)).toHaveLength(2);
    expect(fake.createdIssues).toEqual([]);
  });

  it('creates the issue here when GitHub refuses the repository issue', async () => {
    const s = await setup(fake);
    await repository(s).patch({ issueSync: 'two_way' });
    fake.control.refuseIssueWrites = true;

    const created = await createIssue(s, { title: 'Kept' });

    expect(created.status).toBe(201);
    const detail = (await s.asOwner.issues({ issueId: created.data!.id }).get()).data!;
    expect(detail.repositoryIssue).toBeNull();
    const connections = await s.asOwner
      .projects({ projectKey: 'MKT' })
      .settings.git.connections.get();
    expect(connections.data![0]!.repositories[0]!.lastError).toContain('acme/site');
  });
});
