import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { authedApi, type Api, createProject } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { settlePullRequestBackfills } from '../../handler';

// Linking a connected repository's open pull requests, against a GitHub API served on
// localhost. The SSRF guard refuses loopback hosts under NODE_ENV=test, so each case runs
// as development.

interface FakePull {
  number: number;
  title: string;
  body?: string;
  head?: string;
  draft?: boolean;
}

function fakeGithub(options: {
  pulls?: FakePull[];
  totalPages?: number;
  rateLimited?: boolean;
  // The pull request list answers only once this resolves.
  gate?: Promise<void>;
}) {
  const pullRequests: string[] = [];
  const pull = (item: FakePull) => ({
    number: item.number,
    title: item.title,
    body: item.body ?? null,
    state: 'open',
    draft: item.draft ?? false,
    html_url: `https://github.com/acme/site/pull/${item.number}`,
    updated_at: '2026-11-30T10:00:00Z',
    user: { login: 'octocat' },
    base: { ref: 'main' },
    head: { ref: item.head ?? `feature-${item.number}`, sha: `sha-${item.number}` },
  });
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const path = url.pathname.slice('/api/v3'.length);
      if (path === '/user') return Response.json({ login: 'octo' });
      if (path === '/repositories/1') {
        return Response.json({
          id: 1,
          full_name: 'acme/site',
          html_url: 'https://git.example/acme/site',
          permissions: { admin: true },
        });
      }
      if (path === '/repos/acme/site/hooks' && req.method === 'GET') return Response.json([]);
      if (path === '/repos/acme/site/hooks' && req.method === 'POST')
        return Response.json({ id: 1, config: { url: 'x' } }, { status: 201 });
      if (path === '/repos/acme/site/pulls') {
        pullRequests.push(url.search);
        await options.gate;
        if (options.rateLimited)
          return Response.json(
            { message: 'API rate limit exceeded' },
            { status: 403, headers: { 'x-ratelimit-remaining': '0' } },
          );
        const page = Number(url.searchParams.get('page'));
        const totalPages = options.totalPages ?? 1;
        const items =
          page === 1
            ? (options.pulls ?? []).map(pull)
            : [pull({ number: 1000 + page, title: `Page ${page}` })];
        const headers = page < totalPages ? { link: '<next>; rel="next"' } : undefined;
        return Response.json(items, { headers });
      }
      return Response.json({ message: 'Not Found' }, { status: 404 });
    },
  });
  return {
    baseUrl: `http://127.0.0.1:${server.port}`,
    pullRequests,
    stop: () => server.stop(true),
  };
}

async function setup(fake: ReturnType<typeof fakeGithub>, enabled = true, settle = true) {
  const owner = await signUpTestUser({ name: 'Owner' });
  const asOwner = authedApi(owner.cookie);
  const created = await createProject(asOwner, { key: 'MKT', name: 'Marketing' });
  const project = asOwner.projects({ projectKey: 'MKT' });
  const view = await project.get();
  const columns = view.data!.columns;
  const backlog = columns[0]!;
  const started = columns.find((column) => column.stateType === 'started')!;
  await project.settings.git.patch({ enabled, onOpenColumnId: started.id });
  const first = (await project.issues.post({ columnId: backlog.id, title: 'One' })).data!;
  const second = (await project.issues.post({ columnId: backlog.id, title: 'Two' })).data!;
  const connection = await asOwner
    .teams({ teamId: created.data!.teamId })
    .settings.git.connections.post({ provider: 'github', baseUrl: fake.baseUrl, token: 't' });
  expect(connection.status).toBe(201);
  const connected = await project.settings.git
    .connections({ connectionId: connection.data!.id })
    .repositories.post({ externalIds: ['1'] });
  expect(connected.status).toBe(200);
  if (settle) await settlePullRequestBackfills();
  return {
    asOwner,
    project,
    backlog,
    first,
    second,
    repositoryId: connected.data!.repositories[0]!.id,
  };
}

async function development(client: Api, issueId: number) {
  return (await client.issues({ issueId }).get()).data!;
}

describe('Pull request backfill', () => {
  const environment = { ...process.env };
  let fake: ReturnType<typeof fakeGithub> | null = null;

  beforeEach(async () => {
    await resetDb();
    process.env.NODE_ENV = 'development';
  });

  afterEach(() => {
    fake?.stop();
    fake = null;
    process.env.NODE_ENV = environment.NODE_ENV;
  });

  it('links the open pull requests that name a key when a repository is connected', async () => {
    fake = fakeGithub({
      pulls: [
        { number: 1, title: 'Header', body: 'Fixes MKT-1', draft: true },
        { number: 2, title: 'Footer', head: 'mkt-2-footer' },
        { number: 3, title: 'Unrelated' },
        { number: 4, title: 'Skip it', body: 'skip MKT-1' },
      ],
    });
    const { asOwner, backlog, first, second } = await setup(fake);

    const one = await development(asOwner, first.id);
    expect(one.development).toMatchObject([
      { kind: 'pull_request', number: 1, draft: true, state: 'open', author: 'octocat' },
    ]);
    const two = await development(asOwner, second.id);
    expect(two.development).toMatchObject([{ number: 2, sourceBranch: 'mkt-2-footer' }]);
    // Backfill moves no issue, although an open column is set.
    expect(one.columnId).toBe(backlog.id);
    expect(two.columnId).toBe(backlog.id);
  });

  it('answers a connect before the backfill ends, and links once it does', async () => {
    let open = () => {};
    const gate = new Promise<void>((resolve) => (open = resolve));
    fake = fakeGithub({ pulls: [{ number: 1, title: 'MKT-1 header' }], gate });
    const { asOwner, first } = await setup(fake, true, false);

    expect((await development(asOwner, first.id)).development).toEqual([]);
    open();
    await settlePullRequestBackfills();
    expect((await development(asOwner, first.id)).development).toMatchObject([{ number: 1 }]);
  });

  it('shows a backfill that failed on connect on the repository', async () => {
    fake = fakeGithub({ rateLimited: true });
    const { project } = await setup(fake);

    const connections = await project.settings.git.connections.get();
    expect(connections.data![0]!.repositories[0]!.lastError).toContain('rate limit');
  });

  it('links on demand, repeats safely and reads at most 300 pull requests', async () => {
    fake = fakeGithub({ pulls: [{ number: 5, title: 'MKT-2 work' }], totalPages: 9 });
    const { asOwner, project, second, repositoryId } = await setup(fake);
    fake.pullRequests.length = 0;

    const result = await project.settings.git
      .repositories({ repositoryId })
      ['pull-requests'].backfill.post();
    expect(result).toMatchObject({ status: 200, data: { pullRequests: 6, linked: 1 } });
    expect(fake.pullRequests).toHaveLength(6);
    expect(fake.pullRequests[0]).toContain('state=open');

    await project.settings.git.repositories({ repositoryId })['pull-requests'].backfill.post();
    expect((await development(asOwner, second.id)).development).toHaveLength(1);
  });

  it('reports a rate limit and leaves the connection in place', async () => {
    fake = fakeGithub({ rateLimited: true });
    const { project, repositoryId } = await setup(fake);

    const result = await project.settings.git
      .repositories({ repositoryId })
      ['pull-requests'].backfill.post();
    expect(result.status).toBe(400);
    expect(JSON.stringify(result.error?.value)).toContain('rate limit');
    const connections = await project.settings.git.connections.get();
    expect(connections.data![0]!.repositories).toMatchObject([{ status: 'connected' }]);
  });

  it('refuses while the integration is off, and does not link on connect', async () => {
    fake = fakeGithub({ pulls: [{ number: 1, title: 'MKT-1' }] });
    const { asOwner, project, first, repositoryId } = await setup(fake, false);
    expect((await development(asOwner, first.id)).development).toEqual([]);

    const result = await project.settings.git
      .repositories({ repositoryId })
      ['pull-requests'].backfill.post();
    expect(result.status).toBe(400);
  });

  it('is refused to a member without the repository permission and to a non-member', async () => {
    fake = fakeGithub({});
    const { asOwner, project, repositoryId } = await setup(fake);
    const member = await signUpTestUser({ name: 'Member' });
    const invite = await project.invites.post({ email: member.email, role: 'member' });
    await authedApi(member.cookie).invites({ token: invite.data!.token }).accept.post();
    const outsider = await signUpTestUser({ name: 'Outsider' });

    for (const client of [authedApi(member.cookie), authedApi(outsider.cookie)]) {
      const result = await client
        .projects({ projectKey: 'MKT' })
        .settings.git.repositories({ repositoryId })
        ['pull-requests'].backfill.post();
      expect([403, 404]).toContain(result.status);
    }
    const other = await asOwner
      .projects({ projectKey: 'MKT' })
      .settings.git.repositories({ repositoryId: repositoryId + 1000 })
      ['pull-requests'].backfill.post();
    expect(other.status).toBe(404);
  });
});
