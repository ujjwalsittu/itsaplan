import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { createHmac } from 'node:crypto';
import ExcelJS from 'exceljs';
import { auth } from '@repo/auth';
import { authedApi, createProject, ownWorkspaceId, type Api } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { mcpRpc } from '#tests/helpers/mcp';
import { createMappedImport } from '#modules/imports/service';

// The import, template, Git, invite and notification settings tools, called the way a client
// calls them: POST /mcp with an API key. Each call runs through the route's own guard.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Data = any;

async function call(apiKey: string, name: string, args: Record<string, unknown> = {}) {
  const result = await mcpRpc(apiKey, 'tools/call', { name, arguments: args });
  return {
    isError: result.isError === true,
    status: result.structuredContent?.status as number,
    data: result.structuredContent?.data as Data,
    text: JSON.stringify(result),
  };
}

async function keyOf(userId: string) {
  return (await auth.api.createApiKey({ body: { userId, name: 'imports-git' } })).key;
}

async function setup() {
  const owner = await signUpTestUser();
  const api = authedApi(owner.cookie);
  const created = (await createProject(api, { key: 'MKT', name: 'Marketing' })).data!;
  return {
    owner,
    api,
    teamId: created.teamId,
    projectId: created.id,
    key: await keyOf(owner.userId),
    workspaceId: await ownWorkspaceId(api),
  };
}

// Confirms the address the way the emailed link does.
async function verifyEmail(email: string) {
  const now = Math.floor(Date.now() / 1000);
  const input = [{ alg: 'HS256' }, { email, iat: now, exp: now + 60 }]
    .map((value) => Buffer.from(JSON.stringify(value)).toString('base64url'))
    .join('.');
  const signature = createHmac('sha256', (await auth.$context).secret)
    .update(input)
    .digest('base64url');
  await auth.api.verifyEmail({ query: { token: `${input}.${signature}` } });
}

async function closeProject(api: Api, teamId: number, projectId: number) {
  await api.teams({ teamId }).mcp.patch({ projects: [{ projectId, enabled: false }] });
}

// A Gitea instance on localhost serving one repository, acme/site, with no labels or issues.
function fakeGitea() {
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname.replace(/^\/api\/v1/, '');
      const repo = {
        id: 1,
        full_name: 'acme/site',
        html_url: 'https://git.example/acme/site',
        permissions: { admin: true },
      };
      if (path === '/user') return Response.json({ login: 'octo', username: 'octo' });
      if (path === '/user/repos') return Response.json([repo]);
      if (path === '/repositories/1') return Response.json(repo);
      if (path === '/repos/acme/site/hooks' && req.method === 'POST') {
        return Response.json({ id: 5, config: { url: 'x' } }, { status: 201 });
      }
      if (path === '/repos/acme/site/hooks/5')
        return Response.json({ id: 5, config: { url: 'x' } });
      if (path.startsWith('/repos/acme/site/')) return Response.json([]);
      return Response.json({ message: 'Not Found' }, { status: 404 });
    },
  });
  return { baseUrl: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
}

const plane = {
  baseUrl: 'https://plane.example.com',
  workspaceSlug: 'acme',
  apiToken: 'plane-secret-token-4711',
  planeProjectId: 'db95831f-b1ff-49e1-91c1-df28cd99bc41',
  planeProjectKey: 'ROOMS',
};

const NEW_TOOLS = [
  'test_plane_connection',
  'preview_plane_import',
  'test_linear_connection',
  'preview_linear_import',
  'test_trello_connection',
  'preview_trello_import',
  'export_project',
  'create_import_job',
  'list_import_jobs',
  'get_import_job',
  'pause_import_job',
  'resume_import_job',
  'cancel_import_job',
  'get_issue_import',
  'confirm_issue_import',
  'cancel_issue_import',
  'get_workspace_project_template',
  'preview_project_template',
  'preview_project_template_import',
  'publish_project_template',
  'unpublish_project_template',
  'list_git_connections',
  'create_git_connection',
  'delete_git_connection',
  'get_project_git_settings',
  'update_project_git_settings',
  'list_project_git_connections',
  'list_git_connection_repositories',
  'connect_git_repositories',
  'disconnect_git_repository',
  'update_git_repository',
  'get_git_repository_mapping',
  'import_git_repository_issues',
  'backfill_git_repository_pull_requests',
  'create_team_invite',
  'list_team_invites',
  'list_team_invite_candidates',
  'send_team_invite_email',
  'renew_team_invite',
  'delete_team_invite',
  'list_received_invites',
  'get_notification_preferences',
  'update_notification_preferences',
  'get_project_notification_preferences',
  'update_project_notification_preferences',
  'get_team_notification_settings',
  'update_team_notification_settings',
];

describe('MCP import, template, Git, invite and notification settings tools', () => {
  beforeEach(resetDb);

  it('lists every new tool and leaves the secret routes out', async () => {
    const { key } = await setup();
    const { tools } = await mcpRpc(key, 'tools/list');
    const names = tools.map((tool: { name: string }) => tool.name);
    expect(names).toEqual(expect.arrayContaining(NEW_TOOLS));
    for (const route of ['/settings/git/secret', '/template-publisher/code']) {
      expect(tools.some((tool: { description: string }) => tool.description.includes(route))).toBe(
        false,
      );
    }
  });

  it('runs an import job without ever returning its token', async () => {
    const { key } = await setup();
    const refused = { isError: true, status: 400 };
    expect(
      await call(key, 'test_plane_connection', {
        projectKey: 'MKT',
        ...plane,
        baseUrl: 'http://127.0.0.1:1',
      }),
    ).toMatchObject(refused);
    expect(
      await call(key, 'preview_plane_import', {
        projectKey: 'MKT',
        ...plane,
        baseUrl: 'http://127.0.0.1:1',
      }),
    ).toMatchObject(refused);
    expect(
      await call(key, 'test_linear_connection', { projectKey: 'MKT', apiToken: ' ' }),
    ).toMatchObject(refused);
    expect(
      await call(key, 'preview_linear_import', { projectKey: 'MKT', apiToken: 'k', teamId: ' ' }),
    ).toMatchObject(refused);
    expect(
      await call(key, 'test_trello_connection', {
        projectKey: 'MKT',
        apiKey: 'key"',
        apiToken: 't',
      }),
    ).toMatchObject(refused);
    expect(
      await call(key, 'preview_trello_import', { projectKey: 'MKT', apiKey: 'k', apiToken: 't' }),
    ).toMatchObject(refused);

    const created = await call(key, 'create_import_job', { projectKey: 'MKT', ...plane });
    expect(created).toMatchObject({ status: 201, data: { source: 'plane', status: 'pending' } });
    const id = created.data.id as number;
    const listed = await call(key, 'list_import_jobs', { projectKey: 'MKT' });
    expect(listed).toMatchObject({ status: 200, data: [{ id }] });
    const read = await call(key, 'get_import_job', { id });
    expect(read).toMatchObject({ status: 200, data: { id } });
    for (const response of [created, listed, read]) {
      expect(response.text).not.toContain(plane.apiToken);
    }
    expect(await call(key, 'pause_import_job', { id })).toMatchObject({
      status: 200,
      data: { status: 'paused' },
    });
    expect(await call(key, 'resume_import_job', { id })).toMatchObject({
      status: 200,
      data: { status: 'pending' },
    });
    expect(await call(key, 'cancel_import_job', { id })).toMatchObject({
      status: 200,
      data: { status: 'failed' },
    });
    expect(await call(key, 'export_project', { projectKey: 'MKT' })).toMatchObject({
      status: 200,
    });
  });

  it('reads, confirms and cancels an import draft', async () => {
    const { api, key, projectId } = await setup();
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Tasks');
    for (const row of [['Task'], ['First'], ['Second']]) sheet.addRow(row);
    const upload = () =>
      workbook.xlsx.writeBuffer().then((bytes) =>
        api.projects({ projectKey: 'MKT' })['chat-attachments'].post({
          filename: 'tasks.xlsx',
          contentBase64: Buffer.from(bytes).toString('base64'),
          contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }),
      );
    const first = await createMappedImport(projectId, (await upload()).data!.id, { title: 'Task' });
    const second = await createMappedImport(projectId, (await upload()).data!.id, {
      title: 'Task',
    });

    expect(await call(key, 'get_issue_import', { importId: first.id })).toMatchObject({
      status: 200,
      data: { status: 'mapped', preview: { totalRows: 2 } },
    });
    expect(await call(key, 'confirm_issue_import', { importId: first.id })).toMatchObject({
      status: 200,
      data: { imported: [{ title: 'First' }, { title: 'Second' }] },
    });
    expect(await call(key, 'cancel_issue_import', { importId: second.id })).toMatchObject({
      status: 204,
    });
    expect(await call(key, 'get_issue_import', { importId: second.id })).toMatchObject({
      data: { status: 'canceled' },
    });
  });

  it('reads, previews and publishes a project template', async () => {
    const { key, workspaceId, projectId } = await setup();
    const template = await call(key, 'create_project_template', {
      workspaceId,
      projectId,
      name: 'Kanban',
    });
    expect(template.status).toBe(201);
    const templateId = template.data.id as number;

    expect(
      await call(key, 'get_workspace_project_template', { workspaceId, templateId }),
    ).toMatchObject({ status: 200, data: { id: templateId, name: 'Kanban' } });
    expect(await call(key, 'preview_project_template', { workspaceId, projectId })).toMatchObject({
      status: 200,
    });
    const exported = await call(key, 'export_project_template', { workspaceId, templateId });
    expect(
      await call(key, 'preview_project_template_import', {
        workspaceId,
        template: exported.data,
      }),
    ).toMatchObject({ status: 200 });
    expect(await call(key, 'publish_project_template', { workspaceId, templateId })).toMatchObject({
      isError: true,
      status: 409,
    });
    expect(
      await call(key, 'unpublish_project_template', { workspaceId, templateId }),
    ).toMatchObject({ status: 204 });
  });

  describe('Git', () => {
    const environment = process.env.NODE_ENV;
    let gitea: ReturnType<typeof fakeGitea> | null = null;

    // The SSRF guard refuses loopback hosts under NODE_ENV=test.
    beforeEach(() => {
      process.env.NODE_ENV = 'development';
    });

    afterEach(() => {
      gitea?.stop();
      gitea = null;
      process.env.NODE_ENV = environment;
    });

    it('connects an account and a repository without returning a secret', async () => {
      gitea = fakeGitea();
      const { api, key, teamId } = await setup();
      const token = 'gitea-secret-token-31337';
      const connection = await call(key, 'create_git_connection', {
        teamId,
        provider: 'gitea',
        baseUrl: gitea.baseUrl,
        token,
      });
      expect(connection).toMatchObject({ status: 201, data: { accountLogin: 'octo' } });
      const connectionId = connection.data.id as number;
      const listed = await call(key, 'list_git_connections', { teamId });
      expect(listed).toMatchObject({ status: 200, data: [{ id: connectionId }] });
      const projectListed = await call(key, 'list_project_git_connections', { projectKey: 'MKT' });
      expect(projectListed).toMatchObject({ status: 200, data: [{ id: connectionId }] });

      const available = await call(key, 'list_git_connection_repositories', {
        projectKey: 'MKT',
        connectionId,
      });
      expect(available).toMatchObject({ status: 200 });
      const connected = await call(key, 'connect_git_repositories', {
        projectKey: 'MKT',
        connectionId,
        externalIds: ['1'],
      });
      expect(connected).toMatchObject({
        status: 200,
        data: { repositories: [{ fullName: 'acme/site' }] },
      });
      const repositoryId = connected.data.repositories[0].id as number;
      const repo = { projectKey: 'MKT', repositoryId };
      expect(await call(key, 'get_git_repository_mapping', repo)).toMatchObject({
        status: 200,
        data: { labels: [] },
      });
      expect(
        await call(key, 'update_git_repository', { ...repo, issueSync: 'one_way' }),
      ).toMatchObject({ status: 200, data: { issueSync: 'one_way' } });
      const settings = await call(key, 'get_project_git_settings', { projectKey: 'MKT' });
      expect(settings).toMatchObject({ status: 200, data: { secret: '' } });
      const updated = await call(key, 'update_project_git_settings', {
        projectKey: 'MKT',
        enabled: true,
      });
      expect(updated).toMatchObject({ status: 200, data: { enabled: true, secret: '' } });
      expect(await call(key, 'import_git_repository_issues', repo)).toMatchObject({
        status: 200,
        data: { created: 0 },
      });
      expect(await call(key, 'backfill_git_repository_pull_requests', repo)).toMatchObject({
        status: 200,
        data: { pullRequests: 0, linked: 0 },
      });
      const webSecret = (await api.projects({ projectKey: 'MKT' }).settings.git.get()).data!.secret;
      expect(webSecret.length).toBeGreaterThan(0);

      for (const response of [connection, listed, projectListed, available, connected, settings]) {
        expect(response.text).not.toContain(token);
        expect(response.text).not.toContain(webSecret);
      }

      expect(await call(key, 'disconnect_git_repository', { ...repo, connectionId })).toMatchObject(
        { status: 204 },
      );
      expect(await call(key, 'delete_git_connection', { teamId, connectionId })).toMatchObject({
        status: 204,
      });
    });
  });

  it('invites to a team and returns the link to whoever may invite', async () => {
    const { key, teamId } = await setup();
    const invitee = await signUpTestUser({ team: false });
    await verifyEmail(invitee.email);
    const invite = await call(key, 'create_team_invite', {
      teamId,
      email: invitee.email,
      role: 'member',
    });
    expect(invite).toMatchObject({ status: 201, data: { token: expect.any(String) } });
    const inviteId = invite.data.id as number;
    expect(await call(key, 'list_team_invites', { teamId })).toMatchObject({
      status: 200,
      data: [{ id: inviteId, token: invite.data.token }],
    });
    expect(await call(await keyOf(invitee.userId), 'list_received_invites')).toMatchObject({
      status: 200,
      data: { total: 1, items: [{ token: invite.data.token }] },
    });
    const candidates = await call(key, 'list_team_invite_candidates', { teamId, search: 'ne' });
    expect([200, 403]).toContain(candidates.status);
    expect(await call(key, 'send_team_invite_email', { teamId, inviteId })).toMatchObject({
      status: 200,
    });
    expect(await call(key, 'renew_team_invite', { teamId, inviteId })).toMatchObject({
      isError: true,
      status: 409,
    });
    expect(await call(key, 'delete_team_invite', { teamId, inviteId })).toMatchObject({
      status: 204,
    });
  });

  it('sets notification preferences and settings without returning a secret', async () => {
    const { key, teamId, projectId } = await setup();
    expect(await call(key, 'get_notification_preferences')).toMatchObject({
      status: 200,
      data: { projects: [{ id: projectId }] },
    });
    expect(
      await call(key, 'update_notification_preferences', {
        projects: [{ projectId, preferences: null }],
      }),
    ).toMatchObject({ status: 204 });
    const current = await call(key, 'get_project_notification_preferences', { projectKey: 'MKT' });
    expect(current.status).toBe(200);
    expect(
      await call(key, 'update_project_notification_preferences', {
        projectKey: 'MKT',
        emailEvents: current.data.emailEvents,
        telegramEvents: current.data.telegramEvents,
      }),
    ).toMatchObject({ status: 200 });

    const secret = 're_mcp_secret_key_24680';
    const set = await call(key, 'update_team_notification_settings', {
      teamId,
      resend: { enabled: true, apiKey: secret },
      from: 'team@example.com',
    });
    expect(set).toMatchObject({ status: 200, data: { resend: { hasApiKey: true } } });
    const read = await call(key, 'get_team_notification_settings', { teamId });
    expect(read).toMatchObject({ status: 200, data: { resend: { enabled: true } } });
    expect(set.text).not.toContain(secret);
    expect(read.text).not.toContain(secret);
  });

  it('refuses a member without the permission', async () => {
    const { api, teamId, workspaceId } = await setup();
    const member = await signUpTestUser();
    const invite = await api
      .projects({ projectKey: 'MKT' })
      .invites.post({ email: member.email, role: 'member' });
    await authedApi(member.cookie).invites({ token: invite.data!.token }).accept.post();
    const memberKey = await keyOf(member.userId);

    for (const [name, args] of [
      ['create_import_job', { projectKey: 'MKT', ...plane }],
      ['get_project_git_settings', { projectKey: 'MKT' }],
      ['create_git_connection', { teamId, provider: 'gitea', token: 't' }],
      ['create_team_invite', { teamId, email: 'x@example.com', role: 'member' }],
      ['get_team_notification_settings', { teamId }],
      ['get_workspace_project_template', { workspaceId, templateId: 1 }],
    ] as const) {
      const result = await call(memberKey, name, args);
      expect(result.isError).toBe(true);
      expect([403, 404]).toContain(result.status);
    }
  });

  it('refuses the project tools for a project MCP does not reach', async () => {
    const { api, key, teamId, projectId, workspaceId } = await setup();
    const job = await call(key, 'create_import_job', { projectKey: 'MKT', ...plane });
    const projectInvite = await api
      .projects({ projectKey: 'MKT' })
      .invites.post({ email: 'someone@example.com', role: 'member' });
    await closeProject(api, teamId, projectId);

    for (const [name, args] of [
      ['create_import_job', { projectKey: 'MKT', ...plane }],
      ['get_import_job', { id: job.data.id }],
      ['cancel_import_job', { id: job.data.id }],
      ['export_project', { projectKey: 'MKT' }],
      ['get_project_git_settings', { projectKey: 'MKT' }],
      ['backfill_git_repository_pull_requests', { projectKey: 'MKT', repositoryId: 1 }],
      ['get_project_notification_preferences', { projectKey: 'MKT' }],
      ['preview_project_template', { workspaceId, projectId }],
      ['send_team_invite_email', { teamId, inviteId: projectInvite.data!.id }],
      ['renew_team_invite', { teamId, inviteId: projectInvite.data!.id }],
      ['delete_team_invite', { teamId, inviteId: projectInvite.data!.id }],
      ['update_notification_preferences', { projects: [{ projectId, preferences: null }] }],
    ] as const) {
      expect(await call(key, name, args)).toMatchObject({ isError: true, status: 403 });
    }
    expect((await call(key, 'list_team_invites', { teamId })).data).toEqual([]);
    expect((await call(key, 'get_notification_preferences')).data.projects).toEqual([]);
    expect((await api.teams({ teamId }).invites.get()).data).toHaveLength(1);
  });

  it('refuses the team tools while the team is closed to MCP', async () => {
    const { api, key, teamId } = await setup();
    await api.teams({ teamId }).mcp.patch({ enabled: false });

    for (const [name, args] of [
      ['list_git_connections', { teamId }],
      ['create_team_invite', { teamId, email: 'x@example.com', role: 'member' }],
      ['list_team_invites', { teamId }],
      ['get_team_notification_settings', { teamId }],
    ] as const) {
      expect(await call(key, name, args)).toMatchObject({ isError: true, status: 403 });
    }
  });

  it('refuses an import job of another project to a request bound to one', async () => {
    const { owner, api, key } = await setup();
    const job = await call(key, 'create_import_job', { projectKey: 'MKT', ...plane });
    const other = await createProject(api, { key: 'OPS', name: 'Ops' });
    const bound = authedApi(owner.cookie, { 'x-agent-project': String(other.data!.id) });
    expect((await bound['import-jobs']({ id: job.data.id }).get()).status).toBe(403);
    expect((await bound['import-jobs']({ id: job.data.id }).pause.post()).status).toBe(403);
  });
});
