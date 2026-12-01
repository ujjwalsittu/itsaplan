import { createHmac } from 'node:crypto';
import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { app } from '../../../../app';
import { authedApi, type Api, createProject } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { createAgent } from '#tests/helpers/agents';

// Issue sync with a repository connected through a provider account, against a GitHub
// served on localhost. The SSRF guard refuses http and loopback hosts under
// NODE_ENV=test, so each case runs as development.

interface FakeIssue {
  number: number;
  title: string;
  body: string;
  state: 'open' | 'closed';
  labels: string[];
  assignees?: string[];
  pullRequest?: boolean;
}

function fakeGithub() {
  const hooks = new Map<number, { url: string; events: string[] }>();
  const issues: FakeIssue[] = [];
  const stateChanges: { number: number; state: string; reason?: string }[] = [];
  // Two-way pushes: every PATCH that writes more than the state.
  const issueUpdates: { number: number; body: Record<string, unknown> }[] = [];
  const createdLabels: string[] = [];
  // The labels the repository issue has now, read before a label push.
  const issueLabels = new Map<number, string[]>();
  // labelPages: 'endless' names a next page of new labels forever; 'stuck' names page 1 again.
  const control = {
    refuseIssueWrites: false,
    labelPages: null as 'endless' | 'stuck' | null,
  };
  const labels = ['bug', 'enhancement'];
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const path = url.pathname.replace(/^\/api\/v3/, '');
      if (path === '/user') return Response.json({ login: 'octo' });
      if (path === '/repositories/1')
        return Response.json({
          id: 1,
          full_name: 'acme/site',
          html_url: 'https://github.example/acme/site',
          permissions: { admin: true },
        });
      if (path === '/repos/acme/site/hooks' && req.method === 'GET')
        return Response.json(
          [...hooks].map(([id, hook]) => ({ id, config: { url: hook.url }, events: hook.events })),
        );
      if (path === '/repos/acme/site/hooks' && req.method === 'POST') {
        const body = (await req.json()) as { config: { url: string }; events: string[] };
        const id = hooks.size + 1;
        hooks.set(id, { url: body.config.url, events: body.events });
        return Response.json({ id }, { status: 201 });
      }
      const hook = path.match(/^\/repos\/acme\/site\/hooks\/(\d+)$/);
      if (hook && req.method === 'PATCH') {
        const body = (await req.json()) as { config: { url: string }; events: string[] };
        hooks.set(Number(hook[1]), { url: body.config.url, events: body.events });
        return Response.json({ id: Number(hook[1]) });
      }
      if (path === '/repos/acme/site/labels' && req.method === 'POST') {
        const body = (await req.json()) as { name: string };
        createdLabels.push(body.name);
        labels.push(body.name);
        return Response.json({ name: body.name }, { status: 201 });
      }
      if (path === '/repos/acme/site/labels') {
        if (!control.labelPages)
          return Response.json(labels.map((name) => ({ name, color: 'EE0701' })));
        const page = Number(url.searchParams.get('page'));
        const full = Array.from({ length: 50 }, (_, i) => ({ name: `label-${page}-${i}` }));
        return Response.json(full, {
          headers:
            control.labelPages === 'endless'
              ? { link: `<x?page=${page + 1}>; rel="next"` }
              : { 'x-next-page': '1' },
        });
      }
      if (path === '/repos/acme/site/issues') {
        const page = Number(url.searchParams.get('page') ?? 1);
        const perPage = Number(url.searchParams.get('per_page') ?? 50);
        const open = issues.filter((issue) => issue.state === 'open');
        return Response.json(
          open.slice((page - 1) * perPage, page * perPage).map((issue) => githubIssue(issue)),
        );
      }
      const issue = path.match(/^\/repos\/acme\/site\/issues\/(\d+)$/);
      if (issue && req.method === 'GET') {
        const number = Number(issue[1]);
        return Response.json(
          githubIssue({
            number,
            title: '',
            body: '',
            state: 'open',
            labels: issueLabels.get(number) ?? [],
          }),
        );
      }
      if (issue && req.method === 'PATCH') {
        if (control.refuseIssueWrites)
          return Response.json(
            { message: 'Resource not accessible by personal access token' },
            { status: 403 },
          );
        const body = (await req.json()) as { state: string; state_reason?: string };
        if (Object.keys(body).some((key) => key !== 'state' && key !== 'state_reason')) {
          issueUpdates.push({ number: Number(issue[1]), body });
          return Response.json({ number: Number(issue[1]) });
        }
        stateChanges.push({
          number: Number(issue[1]),
          state: body.state,
          reason: body.state_reason,
        });
        return Response.json({ number: Number(issue[1]), state: body.state });
      }
      return Response.json({ message: 'Not Found' }, { status: 404 });
    },
  });
  return {
    baseUrl: `http://127.0.0.1:${server.port}`,
    hooks,
    issues,
    stateChanges,
    issueUpdates,
    createdLabels,
    issueLabels,
    control,
    stop: () => server.stop(true),
  };
}

function githubIssue(issue: FakeIssue, stateReason: string | null = null) {
  return {
    number: issue.number,
    title: issue.title,
    body: issue.body,
    html_url: `https://github.example/acme/site/issues/${issue.number}`,
    state: issue.state,
    state_reason: stateReason,
    labels: issue.labels.map((name) => ({ name })),
    assignees: (issue.assignees ?? []).map((login) => ({ login })),
    user: { login: 'contributor' },
    ...(issue.pullRequest ? { pull_request: { url: 'x' } } : {}),
  };
}

interface Setup {
  asOwner: Api;
  ownerId: string;
  teamId: number;
  connectionId: number;
  webhookId: string;
  secret: string;
  repositoryId: number;
  columns: { id: number; stateType: string; name: string }[];
}

async function setup(fake: ReturnType<typeof fakeGithub>): Promise<Setup> {
  const owner = await signUpTestUser({ name: 'Owner' });
  const asOwner = authedApi(owner.cookie);
  const created = await createProject(asOwner, { key: 'MKT', name: 'Marketing' });
  const connection = await asOwner
    .teams({ teamId: created.data!.teamId })
    .settings.git.connections.post({ provider: 'github', baseUrl: fake.baseUrl, token: 't' });
  const connected = await asOwner
    .projects({ projectKey: 'MKT' })
    .settings.git.connections({ connectionId: connection.data!.id })
    .repositories.post({ externalIds: ['1'] });
  const settings = (await asOwner.projects({ projectKey: 'MKT' }).settings.git.get()).data!;
  await asOwner.projects({ projectKey: 'MKT' }).settings.git.patch({ enabled: true });
  const view = (await asOwner.projects({ projectKey: 'MKT' }).get()).data!;
  return {
    asOwner,
    ownerId: owner.userId,
    teamId: created.data!.teamId,
    connectionId: connection.data!.id,
    webhookId: settings.webhookId,
    secret: settings.secret,
    repositoryId: connected.data!.repositories[0]!.id,
    columns: view.columns,
  };
}

function repository(s: Setup) {
  return s.asOwner.projects({ projectKey: 'MKT' }).settings.git.repositories({
    repositoryId: s.repositoryId,
  });
}

async function deliver(s: Setup, event: string, payload: unknown) {
  const body = JSON.stringify(payload);
  const res = await app.handle(
    new Request(`http://localhost/webhooks/git/${s.webhookId}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-github-event': event,
        'x-hub-signature-256': `sha256=${createHmac('sha256', s.secret).update(body).digest('hex')}`,
        'x-github-delivery': crypto.randomUUID(),
      },
      body,
    }),
  );
  return (await res.json()) as { handled: string };
}

function issueEvent(
  action: string,
  issue: FakeIssue,
  extra: { stateReason?: string; changes?: object; sender?: string } = {},
) {
  return {
    action,
    issue: githubIssue(issue, extra.stateReason ?? null),
    repository: { full_name: 'acme/site' },
    sender: { login: extra.sender ?? 'contributor' },
    ...(extra.changes ? { changes: extra.changes } : {}),
  };
}

async function boardIssues(asOwner: Api) {
  const res = await asOwner.projects({ projectKey: 'MKT' }).issues.get({ query: { limit: 500 } });
  return res.data!;
}

const opened: FakeIssue = {
  number: 7,
  title: 'Crash on start',
  body: 'Steps to reproduce',
  state: 'open',
  labels: ['bug', 'question'],
};

describe('Repository issue sync', () => {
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

  it('subscribes the webhook to issue events only while the sync is on', async () => {
    const s = await setup(fake);
    expect([...fake.hooks.values()][0]!.events).not.toContain('issues');

    const on = await repository(s).patch({ issueSync: 'one_way' });
    expect(on.data).toMatchObject({ issueSync: 'one_way', status: 'connected' });
    expect([...fake.hooks.values()][0]!.events).toEqual(
      expect.arrayContaining(['issues', 'issue_comment', 'pull_request']),
    );

    await repository(s).patch({ issueSync: 'off' });
    expect([...fake.hooks.values()][0]!.events).not.toContain('issues');
  });

  it('creates an issue in the chosen column with the mapped labels', async () => {
    const s = await setup(fake);
    const started = s.columns.find((c) => c.stateType === 'started')!;
    const bug = (
      await s.asOwner.projects({ projectKey: 'MKT' }).labels.post({ name: 'Bug', color: '#f00' })
    ).data!;
    await repository(s).patch({
      issueSync: 'one_way',
      issueColumnId: started.id,
      labelMappings: [{ externalName: 'bug', labelId: bug.id, typeId: null }],
    });

    expect(await deliver(s, 'issues', issueEvent('opened', opened))).toMatchObject({
      handled: 'issue',
    });

    const [created] = await boardIssues(s.asOwner);
    const detail = (await s.asOwner.issues({ issueId: created!.id }).get()).data!;
    expect(detail).toMatchObject({
      title: 'Crash on start',
      description: 'Steps to reproduce',
      columnId: started.id,
      labelIds: [bug.id],
    });
    expect(detail.repositoryIssue).toMatchObject({
      provider: 'github',
      repository: 'acme/site',
      number: 7,
      state: 'open',
    });
    const feed = (await s.asOwner.issues({ issueId: created!.id }).feed.get({ query: {} })).data!;
    expect(feed.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ action: 'created', actorName: 'contributor (GitHub)' }),
      ]),
    );
  });

  it('notifies nobody a repository issue mentions', async () => {
    const s = await setup(fake);
    const member = await signUpTestUser();
    const invite = await s.asOwner
      .projects({ projectKey: 'MKT' })
      .invites.post({ email: member.email, role: 'member' });
    const asMember = authedApi(member.cookie);
    await asMember.invites({ token: invite.data!.token }).accept.post();
    await repository(s).patch({ issueSync: 'two_way' });
    const mention = { ...opened, body: `@${member.username} look at this` };

    await deliver(s, 'issues', issueEvent('opened', mention));
    await deliver(
      s,
      'issues',
      issueEvent(
        'edited',
        { ...mention, body: `@${member.username} again` },
        {
          changes: { body: { from: mention.body } },
        },
      ),
    );

    const inbox = await asMember.notifications.get({ query: { types: 'mentioned' } });
    expect(inbox.data!.items).toEqual([]);
    const [created] = await boardIssues(s.asOwner);
    const detail = (await s.asOwner.issues({ issueId: created!.id }).get()).data!;
    expect(detail.description).toBe(`@${member.username} again`);
  });

  it('sets the type of the first mapped label by name and keeps it when the label goes', async () => {
    const s = await setup(fake);
    const types = s.asOwner.projects({ projectKey: 'MKT' })['issue-types'];
    const bugType = (await types.post({ name: 'Bug' })).data!;
    const featureType = (await types.post({ name: 'Feature request' })).data!;
    await repository(s).patch({
      issueSync: 'two_way',
      labelMappings: [
        { externalName: 'bug', labelId: null, typeId: bugType.id },
        { externalName: 'enhancement', labelId: null, typeId: featureType.id },
      ],
    });

    await deliver(s, 'issues', issueEvent('opened', { ...opened, labels: ['enhancement', 'bug'] }));
    const [created] = await boardIssues(s.asOwner);
    const typeOf = async () =>
      (await s.asOwner.issues({ issueId: created!.id }).get()).data!.typeId;
    expect(await typeOf()).toBe(bugType.id);

    await deliver(s, 'issues', issueEvent('unlabeled', { ...opened, labels: ['enhancement'] }));
    expect(await typeOf()).toBe(featureType.id);
    await deliver(s, 'issues', issueEvent('unlabeled', { ...opened, labels: [] }));
    expect(await typeOf()).toBe(featureType.id);
  });

  it('refuses a type of another project', async () => {
    const s = await setup(fake);
    await createProject(s.asOwner, { key: 'OPS', name: 'Ops' });
    const type = (
      await s.asOwner.projects({ projectKey: 'OPS' })['issue-types'].post({ name: 'Bug' })
    ).data!;

    const res = await repository(s).patch({
      labelMappings: [{ externalName: 'bug', labelId: null, typeId: type.id }],
    });
    expect(res.status).toBe(400);
  });

  it('creates one issue when the same repository issue arrives twice', async () => {
    const s = await setup(fake);
    await repository(s).patch({ issueSync: 'one_way' });

    await deliver(s, 'issues', issueEvent('opened', opened));
    await deliver(s, 'issues', issueEvent('opened', opened));

    expect(await boardIssues(s.asOwner)).toHaveLength(1);
  });

  it('ignores issue events while the sync is off', async () => {
    const s = await setup(fake);

    expect(await deliver(s, 'issues', issueEvent('opened', opened))).toMatchObject({
      handled: 'ignored',
    });
    expect(await boardIssues(s.asOwner)).toHaveLength(0);
  });

  it('keeps one-way issues unchanged when the repository edits or closes them', async () => {
    const s = await setup(fake);
    await repository(s).patch({ issueSync: 'one_way' });
    await deliver(s, 'issues', issueEvent('opened', opened));

    const edited = { ...opened, title: 'Renamed', state: 'closed' as const };
    expect(await deliver(s, 'issues', issueEvent('closed', edited))).toMatchObject({
      handled: 'ignored',
    });
    const [issue] = await boardIssues(s.asOwner);
    expect(issue).toMatchObject({ title: 'Crash on start', columnId: s.columns[0]!.id });
  });

  it('copies two-way edits, label changes and state changes of the repository issue', async () => {
    const s = await setup(fake);
    const canceled = s.columns.find((c) => c.stateType === 'canceled')!;
    const labelsApi = s.asOwner.projects({ projectKey: 'MKT' }).labels;
    const bug = (await labelsApi.post({ name: 'Bug', color: '#f00' })).data!;
    const feature = (await labelsApi.post({ name: 'Feature', color: '#0f0' })).data!;
    const local = (await labelsApi.post({ name: 'Local', color: '#00f' })).data!;
    await repository(s).patch({
      issueSync: 'two_way',
      labelMappings: [
        { externalName: 'bug', labelId: bug.id, typeId: null },
        { externalName: 'enhancement', labelId: feature.id, typeId: null },
      ],
    });
    await deliver(s, 'issues', issueEvent('opened', opened));
    const [created] = await boardIssues(s.asOwner);
    await s.asOwner.issues({ issueId: created!.id }).patch({ labelIds: [bug.id, local.id] });

    await deliver(
      s,
      'issues',
      issueEvent(
        'edited',
        { ...opened, title: 'Crash on launch', body: 'ignored' },
        {
          changes: { title: { from: 'Crash on start' } },
        },
      ),
    );
    await deliver(s, 'issues', issueEvent('labeled', { ...opened, labels: ['enhancement'] }));
    let issue = (await s.asOwner.issues({ issueId: created!.id }).get()).data!;
    expect(issue).toMatchObject({ title: 'Crash on launch', description: 'Steps to reproduce' });
    expect([...issue.labelIds].sort()).toEqual([feature.id, local.id].sort());

    await deliver(
      s,
      'issues',
      issueEvent('closed', { ...opened, state: 'closed' }, { stateReason: 'not_planned' }),
    );
    issue = (await s.asOwner.issues({ issueId: created!.id }).get()).data!;
    expect(issue.columnId).toBe(canceled.id);
    expect(issue.repositoryIssue).toMatchObject({ state: 'closed' });
    // The move came from the repository, so nothing is sent back to it.
    expect(fake.stateChanges).toEqual([]);

    await deliver(s, 'issues', issueEvent('reopened', opened));
    issue = (await s.asOwner.issues({ issueId: created!.id }).get()).data!;
    expect(issue.columnId).toBe(s.columns[0]!.id);
  });

  it('closes and reopens the repository issue when the issue changes state here', async () => {
    const s = await setup(fake);
    const done = s.columns.find((c) => c.stateType === 'completed')!;
    const canceled = s.columns.find((c) => c.stateType === 'canceled')!;
    await repository(s).patch({ issueSync: 'one_way' });
    await deliver(s, 'issues', issueEvent('opened', opened));
    const [created] = await boardIssues(s.asOwner);

    await s.asOwner.issues({ issueId: created!.id }).patch({ columnId: done.id });
    await s.asOwner.issues({ issueId: created!.id }).patch({ columnId: canceled.id });
    await s.asOwner.issues({ issueId: created!.id }).patch({ columnId: s.columns[0]!.id });

    expect(fake.stateChanges).toEqual([
      { number: 7, state: 'closed', reason: 'completed' },
      { number: 7, state: 'open', reason: undefined },
    ]);
  });

  it('shows on the repository a status change the provider refused, until one succeeds', async () => {
    const s = await setup(fake);
    const done = s.columns.find((c) => c.stateType === 'completed')!;
    await repository(s).patch({ issueSync: 'one_way' });
    await deliver(s, 'issues', issueEvent('opened', opened));
    const [created] = await boardIssues(s.asOwner);
    const repositoryState = async () => {
      const connections = await s.asOwner
        .projects({ projectKey: 'MKT' })
        .settings.git.connections.get();
      return connections.data![0]!.repositories[0]!;
    };

    fake.control.refuseIssueWrites = true;
    const moved = await s.asOwner.issues({ issueId: created!.id }).patch({ columnId: done.id });
    expect(moved.data).toMatchObject({ columnId: done.id });
    expect((await repositoryState()).lastError).toContain('acme/site#7');

    fake.control.refuseIssueWrites = false;
    await s.asOwner.issues({ issueId: created!.id }).patch({ columnId: s.columns[0]!.id });
    await s.asOwner.issues({ issueId: created!.id }).patch({ columnId: done.id });
    expect((await repositoryState()).lastError).toBeNull();
    expect(fake.stateChanges).toEqual([{ number: 7, state: 'closed', reason: 'completed' }]);
  });

  it('adds repository comments to the issue only when comment sync is on', async () => {
    const s = await setup(fake);
    await repository(s).patch({ issueSync: 'one_way' });
    await deliver(s, 'issues', issueEvent('opened', opened));
    const [created] = await boardIssues(s.asOwner);
    const comment = (body: string, pullRequest = false) => ({
      action: 'created',
      issue: githubIssue({ ...opened, pullRequest }),
      comment: { body, user: { login: 'reviewer' } },
      repository: { full_name: 'acme/site' },
    });

    expect(await deliver(s, 'issue_comment', comment('Before'))).toMatchObject({
      handled: 'ignored',
    });
    await repository(s).patch({ issueComments: true });
    expect(await deliver(s, 'issue_comment', comment('Same here'))).toMatchObject({
      handled: 'comment',
    });
    expect(await deliver(s, 'issue_comment', comment('On a PR', true))).toMatchObject({
      handled: 'ignored',
    });

    const feed = (await s.asOwner.issues({ issueId: created!.id }).feed.get({ query: {} })).data!;
    const comments = feed.items.filter((item) => item.kind === 'comment');
    expect(comments).toMatchObject([{ body: 'Same here', actorName: 'reviewer (GitHub)' }]);
  });

  it('imports open issues page by page and skips the ones already linked', async () => {
    const s = await setup(fake);
    await repository(s).patch({ issueSync: 'one_way' });
    for (let number = 1; number <= 52; number++)
      fake.issues.push({ number, title: `Issue ${number}`, body: '', state: 'open', labels: [] });
    fake.issues.push({
      number: 53,
      title: 'A PR',
      body: '',
      state: 'open',
      labels: [],
      pullRequest: true,
    });
    await deliver(s, 'issues', issueEvent('opened', fake.issues[0]!));

    const first = await repository(s).issues.import.post({});
    expect(first.data).toEqual({ created: 49, skipped: 1, nextPage: 2 });
    const second = await repository(s).issues.import.post({ page: 2 });
    expect(second.data).toEqual({ created: 2, skipped: 0, nextPage: null });
    const again = await repository(s).issues.import.post({});
    expect(again.data).toMatchObject({ created: 0, skipped: 50 });

    expect(await boardIssues(s.asOwner)).toHaveLength(52);
  });

  it('refuses an import while the sync is off', async () => {
    const s = await setup(fake);

    const res = await repository(s).issues.import.post({});
    expect(res.status).toBe(400);
  });

  it("lists the repository's labels with their mappings", async () => {
    const s = await setup(fake);
    const bug = (
      await s.asOwner.projects({ projectKey: 'MKT' }).labels.post({ name: 'Bug', color: '#f00' })
    ).data!;
    await repository(s).patch({
      labelMappings: [{ externalName: 'removed', labelId: bug.id, typeId: null }],
    });

    const res = await repository(s).mapping.get();
    expect(res.data).toEqual({
      labels: [
        { name: 'bug', color: '#ee0701' },
        { name: 'enhancement', color: '#ee0701' },
        { name: 'removed', color: null },
      ],
      labelMappings: [{ externalName: 'removed', labelId: bug.id, typeId: null }],
    });
  });

  it('refuses a column or a label of another project', async () => {
    const s = await setup(fake);
    await createProject(s.asOwner, { key: 'OPS', name: 'Ops' });
    const other = (await s.asOwner.projects({ projectKey: 'OPS' }).get()).data!;
    const label = (
      await s.asOwner.projects({ projectKey: 'OPS' }).labels.post({ name: 'Bug', color: '#f00' })
    ).data!;

    expect((await repository(s).patch({ issueColumnId: other.columns[0]!.id })).status).toBe(400);
    expect(
      (
        await repository(s).patch({
          labelMappings: [{ externalName: 'bug', labelId: label.id, typeId: null }],
        })
      ).status,
    ).toBe(400);
  });

  it('closes the repository issue when its column is deleted into a closed one', async () => {
    const s = await setup(fake);
    const done = s.columns.find((c) => c.stateType === 'completed')!;
    const triage = (
      await s.asOwner
        .projects({ projectKey: 'MKT' })
        .columns.post({ name: 'Triage', stateType: 'backlog' })
    ).data!;
    await repository(s).patch({ issueSync: 'one_way', issueColumnId: triage.id });
    await deliver(s, 'issues', issueEvent('opened', opened));

    await s.asOwner
      .projects({ projectKey: 'MKT' })
      .columns({ columnId: triage.id })
      .delete({ mode: 'move', targetColumnId: done.id });

    expect(fake.stateChanges).toEqual([{ number: 7, state: 'closed', reason: 'completed' }]);
  });

  it('leaves the repository issue alone once its issue moves to another project', async () => {
    const s = await setup(fake);
    await createProject(s.asOwner, { key: 'OPS', name: 'Ops' });
    const ops = (await s.asOwner.projects({ projectKey: 'OPS' }).get()).data!;
    const opsDone = ops.columns.find((c) => c.stateType === 'completed')!;
    await repository(s).patch({ issueSync: 'two_way', issueComments: true });
    await deliver(s, 'issues', issueEvent('opened', opened));
    const [created] = await boardIssues(s.asOwner);

    await s.asOwner.issues({ issueId: created!.id }).move.post({ projectId: ops.project.id });
    await s.asOwner.issues({ issueId: created!.id }).patch({ columnId: opsDone.id });
    const edit = issueEvent('edited', { ...opened, title: 'Renamed' }, { changes: { title: {} } });
    const comment = {
      action: 'created',
      issue: githubIssue(opened),
      comment: { body: 'Still here?', user: { login: 'reviewer' } },
      repository: { full_name: 'acme/site' },
    };

    expect(await deliver(s, 'issues', edit)).toMatchObject({ handled: 'ignored' });
    expect(await deliver(s, 'issue_comment', comment)).toMatchObject({ handled: 'ignored' });
    expect(fake.stateChanges).toEqual([]);
    const detail = (await s.asOwner.issues({ issueId: created!.id }).get()).data!;
    expect(detail).toMatchObject({ title: opened.title, repositoryIssue: null });
  });

  it('adds a repository issue to a column at its hard WIP limit', async () => {
    const s = await setup(fake);
    const triage = (
      await s.asOwner
        .projects({ projectKey: 'MKT' })
        .columns.post({ name: 'Triage', stateType: 'backlog', wipLimit: 1, wipMode: 'hard' })
    ).data!;
    await repository(s).patch({ issueSync: 'one_way', issueColumnId: triage.id });

    await deliver(s, 'issues', issueEvent('opened', opened));
    await deliver(s, 'issues', issueEvent('opened', { ...opened, number: 8 }));

    const issues = await boardIssues(s.asOwner);
    expect(issues.filter((item) => item.columnId === triage.id)).toHaveLength(2);
  });

  it('starts no status agent run for imported issues, only for a new one', async () => {
    const s = await setup(fake);
    const agent = (
      await createAgent(s.asOwner, 'MKT', {
        name: 'Triage Bot',
        username: 'triage',
        kind: 'internal',
      })
    ).data!.agent;
    const schedules = s.asOwner.projects({ projectKey: 'MKT' })['agent-schedules'];
    const schedule = (
      await schedules.post({
        agentId: agent.id,
        name: 'Triage',
        type: 'status',
        columnId: s.columns[0]!.id,
      })
    ).data!;
    await repository(s).patch({ issueSync: 'one_way' });
    fake.issues.push({ ...opened, number: 1 }, { ...opened, number: 2 });

    await repository(s).issues.import.post({});
    const runs = async () => (await schedules({ scheduleId: schedule.id }).runs.get()).data!;
    expect(await runs()).toEqual([]);

    await deliver(s, 'issues', issueEvent('opened', { ...opened, number: 3 }));
    expect(await runs()).toHaveLength(1);
  });

  it('syncs nothing in either direction while the repository integration is off', async () => {
    const s = await setup(fake);
    const done = s.columns.find((c) => c.stateType === 'completed')!;
    await repository(s).patch({ issueSync: 'two_way' });
    await deliver(s, 'issues', issueEvent('opened', opened));
    const [created] = await boardIssues(s.asOwner);
    await s.asOwner.projects({ projectKey: 'MKT' }).settings.git.patch({ enabled: false });

    const res = await deliver(s, 'issues', issueEvent('opened', { ...opened, number: 8 }));
    await s.asOwner.issues({ issueId: created!.id }).patch({ columnId: done.id });

    expect(res).toMatchObject({ handled: 'disabled' });
    expect(await boardIssues(s.asOwner)).toHaveLength(1);
    expect(fake.stateChanges).toEqual([]);
    expect((await repository(s).issues.import.post({})).status).toBe(400);
  });

  it('stops reading labels from a server whose pages never end or never advance', async () => {
    const s = await setup(fake);

    fake.control.labelPages = 'endless';
    expect((await repository(s).mapping.get()).data!.labels).toHaveLength(1000);
    fake.control.labelPages = 'stuck';
    expect((await repository(s).mapping.get()).data!.labels).toHaveLength(50);
  });

  it('answers 404 for a repository of another project on every repository route', async () => {
    const s = await setup(fake);
    await createProject(s.asOwner, { key: 'OPS', name: 'Ops' });
    const elsewhere = s.asOwner
      .projects({ projectKey: 'OPS' })
      .settings.git.repositories({ repositoryId: s.repositoryId });

    expect((await elsewhere.patch({ issueSync: 'one_way' })).status).toBe(404);
    expect((await elsewhere.mapping.get()).status).toBe(404);
    expect((await elsewhere.issues.import.post({})).status).toBe(404);
  });

  it('refuses a label mapping or an import page outside the limits', async () => {
    const s = await setup(fake);
    const mapping = (externalName: string) => ({ externalName, labelId: null, typeId: null });
    await repository(s).patch({ issueSync: 'one_way' });

    expect((await repository(s).patch({ labelMappings: [mapping('')] })).status).toBe(400);
    expect((await repository(s).patch({ labelMappings: [mapping('x'.repeat(201))] })).status).toBe(
      400,
    );
    const many = Array.from({ length: 501 }, (_, i) => mapping(`label-${i}`));
    expect((await repository(s).patch({ labelMappings: many })).status).toBe(400);
    expect((await repository(s).patch({ labelMappings: many.slice(0, 500) })).status).toBe(200);
    expect((await repository(s).issues.import.post({ page: 0 })).status).toBe(400);
  });

  it('lets only a member who may edit repositories reach the repository routes', async () => {
    const s = await setup(fake);
    const outsider = authedApi((await signUpTestUser({ name: 'Outsider' })).cookie);
    const scope = outsider
      .projects({ projectKey: 'MKT' })
      .settings.git.repositories({ repositoryId: s.repositoryId });

    expect((await scope.patch({ issueSync: 'two_way' })).status).toBe(403);
    expect((await scope.mapping.get()).status).toBe(403);
    expect((await scope.issues.import.post({})).status).toBe(403);
  });
  async function addMember(s: Setup) {
    const member = await signUpTestUser({ name: 'Member' });
    const invite = await s.asOwner
      .projects({ projectKey: 'MKT' })
      .invites.post({ email: member.email, role: 'member' });
    await authedApi(member.cookie).invites({ token: invite.data!.token }).accept.post();
    return member;
  }

  function mapLogin(s: Setup, providerLogin: string, userId: string) {
    return s.asOwner
      .teams({ teamId: s.teamId })
      .settings.git.connections({ connectionId: s.connectionId })
      ['user-mappings'].put({ providerLogin, userId });
  }

  async function issueDetail(s: Setup) {
    const [created] = await boardIssues(s.asOwner);
    return (await s.asOwner.issues({ issueId: created!.id }).get()).data!;
  }

  it('assigns the member a mapped login stands for and ignores unmapped logins', async () => {
    const s = await setup(fake);
    const member = await addMember(s);
    await repository(s).patch({ issueSync: 'two_way' });
    expect((await mapLogin(s, 'Dev', member.userId)).status).toBe(200);

    await deliver(s, 'issues', issueEvent('opened', { ...opened, assignees: ['stranger', 'dev'] }));
    expect((await issueDetail(s)).assigneeUserId).toBe(member.userId);

    await deliver(s, 'issues', issueEvent('unassigned', { ...opened, assignees: ['stranger'] }));
    const detail = await issueDetail(s);
    expect(detail.assigneeUserId).toBeNull();
    const feed = (await s.asOwner.issues({ issueId: detail.id }).feed.get({ query: {} })).data!;
    expect(feed.items).toEqual(
      expect.arrayContaining([expect.objectContaining({ actorName: 'GitHub' })]),
    );

    await s.asOwner.issues({ issueId: detail.id }).patch({ assigneeUserId: s.ownerId });
    await deliver(s, 'issues', issueEvent('assigned', { ...opened, assignees: ['stranger'] }));
    expect((await issueDetail(s)).assigneeUserId).toBe(s.ownerId);
  });

  it('ignores two-way changes and comments the connection itself sent', async () => {
    const s = await setup(fake);
    await repository(s).patch({ issueSync: 'two_way', issueComments: true });

    // The owner of the token may open issues in the repository.
    expect(
      await deliver(s, 'issues', issueEvent('opened', opened, { sender: 'Octo' })),
    ).toMatchObject({ handled: 'issue' });
    const edit = issueEvent('edited', { ...opened, title: 'Echo' }, { sender: 'octo' });
    expect(await deliver(s, 'issues', edit)).toMatchObject({ handled: 'ignored' });
    const comment = {
      action: 'created',
      issue: githubIssue(opened),
      comment: { body: 'Echo', user: { login: 'octo' } },
      repository: { full_name: 'acme/site' },
      sender: { login: 'octo' },
    };
    expect(await deliver(s, 'issue_comment', comment)).toMatchObject({ handled: 'ignored' });
    expect((await issueDetail(s)).title).toBe(opened.title);
  });

  it('sends each changed field of a two-way issue to GitHub', async () => {
    const s = await setup(fake);
    const done = s.columns.find((c) => c.stateType === 'completed')!;
    const labelsApi = s.asOwner.projects({ projectKey: 'MKT' }).labels;
    const bug = (await labelsApi.post({ name: 'Bug', color: '#f00' })).data!;
    const local = (await labelsApi.post({ name: 'Local', color: '#00f' })).data!;
    await repository(s).patch({
      issueSync: 'two_way',
      labelMappings: [{ externalName: 'bug', labelId: bug.id, typeId: null }],
    });
    await mapLogin(s, 'owner-gh', s.ownerId);
    await deliver(s, 'issues', issueEvent('opened', opened));
    const { id } = await issueDetail(s);
    const edit = s.asOwner.issues({ issueId: id });
    const last = () => fake.issueUpdates.at(-1)?.body;

    await edit.patch({ title: 'New title' });
    expect(last()).toEqual({ title: 'New title' });
    await edit.patch({ description: 'New body' });
    expect(last()).toEqual({ body: 'New body' });

    fake.issueLabels.set(7, ['bug', 'question']);
    await edit.patch({ labelIds: [bug.id, local.id] });
    expect([...(last()!.labels as string[])].sort()).toEqual(['Local', 'bug', 'question']);
    expect(fake.createdLabels).toEqual(['Local']);

    await edit.patch({ assigneeUserId: s.ownerId });
    expect(last()).toEqual({ assignees: ['owner-gh'] });
    await edit.patch({ assigneeUserId: null });
    expect(last()).toEqual({ assignees: [] });

    await edit.patch({ columnId: done.id });
    expect(fake.stateChanges).toEqual([{ number: 7, state: 'closed', reason: 'completed' }]);
    expect(fake.issueUpdates).toHaveLength(5);
  });

  it('sends nothing for a change from GitHub or one that leaves the synced fields as they are', async () => {
    const s = await setup(fake);
    await repository(s).patch({ issueSync: 'two_way' });
    await deliver(s, 'issues', issueEvent('opened', opened));
    const { id } = await issueDetail(s);

    const edit = issueEvent(
      'edited',
      { ...opened, title: 'From GitHub' },
      { changes: { title: {} } },
    );
    await deliver(s, 'issues', edit);
    expect((await issueDetail(s)).title).toBe('From GitHub');
    await s.asOwner.issues({ issueId: id }).patch({ title: 'From GitHub', priority: 'high' });

    expect(fake.issueUpdates).toEqual([]);
    expect(fake.stateChanges).toEqual([]);
  });

  it('sends no field changes in one-way mode', async () => {
    const s = await setup(fake);
    await repository(s).patch({ issueSync: 'one_way' });
    await deliver(s, 'issues', issueEvent('opened', opened));
    const { id } = await issueDetail(s);

    await s.asOwner.issues({ issueId: id }).patch({ title: 'Only here', description: 'Local' });

    expect(fake.issueUpdates).toEqual([]);
  });

  it('keeps the change here when GitHub refuses it', async () => {
    const s = await setup(fake);
    await repository(s).patch({ issueSync: 'two_way' });
    await deliver(s, 'issues', issueEvent('opened', opened));
    const { id } = await issueDetail(s);
    fake.control.refuseIssueWrites = true;

    const res = await s.asOwner.issues({ issueId: id }).patch({ title: 'Kept' });

    expect(res.data).toMatchObject({ title: 'Kept' });
    const connections = await s.asOwner
      .projects({ projectKey: 'MKT' })
      .settings.git.connections.get();
    expect(connections.data![0]!.repositories[0]!.lastError).toContain('acme/site#7');

    fake.control.refuseIssueWrites = false;
    await s.asOwner.issues({ issueId: id }).patch({ description: 'Retry' });
    expect(fake.issueUpdates.at(-1)?.body).toEqual({ title: 'Kept', body: 'Retry' });
  });
});
