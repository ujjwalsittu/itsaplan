import { createHmac } from 'node:crypto';
import { app } from '../../../app';
import { authedApi, type Api, createProject } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';

// A GitHub served on localhost, for the sync of a repository connected through a
// provider account. The SSRF guard refuses http and loopback hosts under
// NODE_ENV=test, so each case runs as development.

export interface FakeIssue {
  number: number;
  title: string;
  body: string;
  state: 'open' | 'closed';
  labels: string[];
  assignees?: string[];
  pullRequest?: boolean;
}

export function fakeGithub() {
  const hooks = new Map<number, { url: string; events: string[] }>();
  const issues: FakeIssue[] = [];
  const stateChanges: { number: number; state: string; reason?: string }[] = [];
  // Two-way pushes: every PATCH that writes more than the state.
  const issueUpdates: { number: number; body: Record<string, unknown> }[] = [];
  const createdLabels: string[] = [];
  // Comment and issue writes, in the order they arrived.
  const comments: { method: string; number?: number; id: number; body?: string }[] = [];
  const createdIssues: { number: number; body: Record<string, unknown> }[] = [];
  // The labels the repository issue has now, read before a label push.
  const issueLabels = new Map<number, string[]>();
  const issueAssignees = new Map<number, string[]>();
  // labelPages: 'endless' names a next page of new labels forever; 'stuck' names page 1 again.
  const control = {
    refuseIssueWrites: false,
    labelPages: null as 'endless' | 'stuck' | null,
    // Runs before a created issue is answered, as GitHub may deliver its webhook first.
    onIssueCreated: null as ((number: number) => void) | null,
  };
  const labels = ['bug', 'enhancement'];
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const path = url.pathname.replace(/^\/api\/v3/, '');
      if (path === '/user') return Response.json({ login: 'octo' });
      // Repository 2 is a second repository a project may connect; it has no issues.
      const repositoryId = path.match(/^\/repositories\/([12])$/)?.[1];
      if (repositoryId) {
        const name = repositoryId === '1' ? 'site' : 'docs';
        return Response.json({
          id: Number(repositoryId),
          full_name: `acme/${name}`,
          html_url: `https://github.example/acme/${name}`,
          permissions: { admin: true },
        });
      }
      const hooksPath = /^\/repos\/acme\/[^/]+\/hooks$/.test(path);
      if (hooksPath && req.method === 'GET')
        return Response.json(
          [...hooks].map(([id, hook]) => ({ id, config: { url: hook.url }, events: hook.events })),
        );
      if (hooksPath && req.method === 'POST') {
        const body = (await req.json()) as { config: { url: string }; events: string[] };
        const id = hooks.size + 1;
        hooks.set(id, { url: body.config.url, events: body.events });
        return Response.json({ id }, { status: 201 });
      }
      const hook = path.match(/^\/repos\/acme\/[^/]+\/hooks\/(\d+)$/);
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
      if (path === '/repos/acme/site/issues' && req.method === 'POST') {
        if (control.refuseIssueWrites) return refused();
        const number = 100 + createdIssues.length;
        createdIssues.push({ number, body: (await req.json()) as Record<string, unknown> });
        control.onIssueCreated?.(number);
        return Response.json(
          { number, html_url: `https://github.example/acme/site/issues/${number}` },
          { status: 201 },
        );
      }
      const newComment = path.match(/^\/repos\/acme\/site\/issues\/(\d+)\/comments$/);
      if (newComment && req.method === 'POST') {
        if (control.refuseIssueWrites) return refused();
        const id = 5000 + comments.length;
        const { body } = (await req.json()) as { body: string };
        comments.push({ method: 'POST', number: Number(newComment[1]), id, body });
        return Response.json({ id, body }, { status: 201 });
      }
      const comment = path.match(/^\/repos\/acme\/site\/issues\/comments\/(\d+)$/);
      if (comment && (req.method === 'PATCH' || req.method === 'DELETE')) {
        if (control.refuseIssueWrites) return refused();
        const id = Number(comment[1]);
        if (req.method === 'DELETE') {
          comments.push({ method: 'DELETE', id });
          return new Response(null, { status: 204 });
        }
        const { body } = (await req.json()) as { body: string };
        comments.push({ method: 'PATCH', id, body });
        return Response.json({ id, body });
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
            assignees: issueAssignees.get(number) ?? [],
          }),
        );
      }
      if (issue && req.method === 'PATCH') {
        if (control.refuseIssueWrites) return refused();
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
    comments,
    createdIssues,
    issueLabels,
    issueAssignees,
    control,
    stop: () => server.stop(true),
  };
}

function refused() {
  return Response.json(
    { message: 'Resource not accessible by personal access token' },
    { status: 403 },
  );
}

export function githubIssue(issue: FakeIssue, stateReason: string | null = null) {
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

export interface Setup {
  asOwner: Api;
  ownerId: string;
  teamId: number;
  connectionId: number;
  webhookId: string;
  secret: string;
  repositoryId: number;
  columns: { id: number; stateType: string; name: string }[];
}

export async function setup(fake: ReturnType<typeof fakeGithub>): Promise<Setup> {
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

export function repository(s: Setup) {
  return s.asOwner.projects({ projectKey: 'MKT' }).settings.git.repositories({
    repositoryId: s.repositoryId,
  });
}

export async function deliver(s: Setup, event: string, payload: unknown) {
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

export function issueEvent(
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

export async function boardIssues(asOwner: Api) {
  const res = await asOwner.projects({ projectKey: 'MKT' }).issues.get({ query: { limit: 500 } });
  return res.data!;
}

export const opened: FakeIssue = {
  number: 7,
  title: 'Crash on start',
  body: 'Steps to reproduce',
  state: 'open',
  labels: ['bug', 'question'],
};

export async function addMember(s: Setup) {
  const member = await signUpTestUser({ name: 'Member' });
  const invite = await s.asOwner
    .projects({ projectKey: 'MKT' })
    .invites.post({ email: member.email, role: 'member' });
  await authedApi(member.cookie).invites({ token: invite.data!.token }).accept.post();
  return member;
}

export function mapLogin(s: Setup, providerLogin: string, userId: string) {
  return s.asOwner
    .teams({ teamId: s.teamId })
    .settings.git.connections({ connectionId: s.connectionId })
    ['user-mappings'].put({ providerLogin, userId });
}
