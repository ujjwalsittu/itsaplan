import { beforeEach, describe, expect, it } from 'bun:test';
import { auth } from '@repo/auth';
import { api as anonymous, authedApi, createProject, type Api } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { mcpRpc } from '#tests/helpers/mcp';
import { createRole } from '#tests/helpers/roles';

// The inbox, brief, people-picker and sharing tools, called the way a client calls them:
// POST /mcp with an API key. Each call runs through the route's own guard.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Data = any;

async function call(apiKey: string, name: string, args: Record<string, unknown> = {}) {
  const result = await mcpRpc(apiKey, 'tools/call', { name, arguments: args });
  return {
    isError: result.isError === true,
    status: result.structuredContent?.status as number,
    data: result.structuredContent?.data as Data,
  };
}

async function keyOf(userId: string) {
  return (await auth.api.createApiKey({ body: { userId, name: 'inbox-sharing' } })).key;
}

async function addMember(asOwner: Api, roleId?: number) {
  const user = await signUpTestUser();
  const invite = await asOwner
    .projects({ projectKey: 'MKT' })
    .invites.post({ email: user.email, role: 'member', roleId });
  const api = authedApi(user.cookie);
  await api.invites({ token: invite.data!.token }).accept.post();
  return { userId: user.userId, api, key: await keyOf(user.userId) };
}

async function setup() {
  const owner = await signUpTestUser();
  const api = authedApi(owner.cookie);
  const created = await createProject(api, { key: 'MKT', name: 'Marketing' });
  const columnId = (await api.projects({ projectKey: 'MKT' }).get()).data!.columns[0].id;
  const key = await keyOf(owner.userId);
  const member = await addMember(api);
  const issue = await call(key, 'create_issue', {
    projectKey: 'MKT',
    columnId,
    title: 'Task',
    assigneeUserId: member.userId,
  });
  expect(issue.status).toBe(201);
  return {
    owner,
    api,
    key,
    member,
    projectId: created.data!.id,
    teamId: created.data!.teamId,
    issueId: issue.data.id as number,
    identifier: issue.data.identifier as string,
  };
}

const NEW_TOOLS = [
  'delete_notifications',
  'delete_notification',
  'snooze_notification',
  'get_brief_summary',
  'mark_brief_seen',
  'list_document_threads_for_you',
  'list_document_access_candidates',
  'list_note_board_access_candidates',
  'list_mention_candidates',
  'list_document_mention_candidates',
  'share_issue',
  'unshare_issue',
  'list_issue_shared_documents',
  'share_view',
  'unshare_view',
  'share_document',
  'unshare_document',
  'list_project_shares',
  'revoke_project_shares',
];

async function inbox(key: string) {
  return (await call(key, 'list_notifications', { includeSnoozed: 'true' })).data.items as {
    id: number;
  }[];
}

describe('MCP inbox, brief, people and sharing tools', () => {
  beforeEach(resetDb);

  it('lists every new tool', async () => {
    const { key } = await setup();
    const { tools } = await mcpRpc(key, 'tools/list');
    expect(tools.map((tool: { name: string }) => tool.name)).toEqual(
      expect.arrayContaining(NEW_TOOLS),
    );
  });

  it('snoozes and deletes notifications', async () => {
    const { member } = await setup();
    const [notification] = await inbox(member.key);

    const until = new Date(Date.now() + 3_600_000).toISOString();
    expect(
      await call(member.key, 'snooze_notification', { id: notification.id, until }),
    ).toMatchObject({ status: 204 });
    expect((await call(member.key, 'list_notifications')).data.items).toEqual([]);
    expect(
      await call(member.key, 'snooze_notification', { id: notification.id, until: null }),
    ).toMatchObject({ status: 204 });
    expect((await call(member.key, 'list_notifications')).data.items).toHaveLength(1);

    expect(await call(member.key, 'delete_notification', { id: notification.id })).toMatchObject({
      status: 204,
    });
    expect(await inbox(member.key)).toEqual([]);
    expect(await call(member.key, 'delete_notification', { id: notification.id })).toMatchObject({
      isError: true,
      status: 404,
    });
  });

  it('deletes the inbox by scope', async () => {
    const { member } = await setup();
    expect(await call(member.key, 'delete_notifications', { scope: 'read' })).toMatchObject({
      status: 200,
      data: { count: 0 },
    });
    expect(await call(member.key, 'delete_notifications', { scope: 'all' })).toMatchObject({
      status: 200,
      data: { count: 1 },
    });
    expect(await inbox(member.key)).toEqual([]);
  });

  it('keeps the notifications of a project MCP does not reach', async () => {
    const { api, member, teamId, projectId } = await setup();
    const [notification] = await inbox(member.key);
    await api.teams({ teamId }).mcp.patch({ projects: [{ projectId, enabled: false }] });

    expect(
      await call(member.key, 'snooze_notification', { id: notification.id, until: null }),
    ).toMatchObject({ isError: true, status: 404 });
    expect(await call(member.key, 'delete_notification', { id: notification.id })).toMatchObject({
      isError: true,
      status: 404,
    });
    expect(await call(member.key, 'delete_notifications', { scope: 'all' })).toMatchObject({
      status: 200,
      data: { count: 0 },
    });
    expect((await member.api.notifications.get({ query: {} })).data!.items).toHaveLength(1);
  });

  it('reads the brief summary and marks the brief seen', async () => {
    const { member } = await setup();
    expect(await call(member.key, 'get_brief_summary')).toMatchObject({
      status: 200,
      data: { text: null, itemIds: [] },
    });
    const seen = await call(member.key, 'mark_brief_seen');
    expect(seen.status).toBe(200);
    expect(typeof seen.data.lastSeenAt).toBe('string');
  });

  it('lists the people a mention or an access grant reaches', async () => {
    const { key, member } = await setup();
    const doc = await call(key, 'create_document', { projectKey: 'MKT', title: 'Plan' });
    expect(doc.status).toBe(201);

    const mentions = await call(key, 'list_mention_candidates', {
      projectKey: 'MKT',
      place: 'comment',
    });
    expect(mentions.status).toBe(200);
    expect(mentions.data.map((c: { userId: string }) => c.userId)).toContain(member.userId);
    const docMentions = await call(key, 'list_document_mention_candidates', {
      projectKey: 'MKT',
      documentId: doc.data.id,
      place: 'text',
    });
    expect(docMentions.data.map((c: { userId: string }) => c.userId)).toContain(member.userId);

    const docCandidates = await call(key, 'list_document_access_candidates', {
      projectKey: 'MKT',
    });
    expect(docCandidates.status).toBe(200);
    expect(docCandidates.data.map((c: { userId: string }) => c.userId)).toContain(member.userId);
    const boardCandidates = await call(key, 'list_note_board_access_candidates', {
      projectKey: 'MKT',
    });
    expect(boardCandidates.status).toBe(200);
    expect(boardCandidates.data.map((c: { userId: string }) => c.userId)).toContain(member.userId);
    expect(await call(key, 'list_document_threads_for_you', { projectKey: 'MKT' })).toMatchObject({
      status: 200,
      data: [],
    });
  });

  it('shares an issue, a view and a document, lists the links and revokes them', async () => {
    const { key, issueId, identifier } = await setup();
    const projectKey = 'MKT';

    const issueShare = await call(key, 'share_issue', { issueId });
    expect(issueShare.status).toBe(200);
    const token = issueShare.data.token as string;
    expect((await anonymous.share.issue({ token }).get()).status).toBe(200);
    expect(await call(key, 'share_issue', { issueId })).toMatchObject({ data: { token } });

    const view = await call(key, 'create_view', { projectKey, name: 'Board' });
    const viewShare = await call(key, 'share_view', { viewId: view.data.id, extended: true });
    expect(viewShare).toMatchObject({ status: 200, data: { token: expect.any(String) } });

    const doc = await call(key, 'create_document', {
      projectKey,
      title: 'Plan',
      content: `Ship ${identifier} first.`,
    });
    const docShare = await call(key, 'share_document', {
      documentId: doc.data.id,
      includeIssues: true,
    });
    expect(docShare).toMatchObject({ status: 200, data: { token: expect.any(String) } });
    expect(await call(key, 'list_issue_shared_documents', { issueId })).toMatchObject({
      status: 200,
      data: [{ documentId: doc.data.id, title: 'Plan' }],
    });

    const shares = await call(key, 'list_project_shares', { projectKey });
    expect(shares).toMatchObject({
      status: 200,
      data: {
        issues: [{ id: issueId }],
        views: [{ id: view.data.id, extended: true }],
        documents: [{ id: doc.data.id }],
        canRevoke: { issues: true, views: true, documents: true },
      },
    });
    expect(JSON.stringify(shares.data)).not.toContain(token);

    expect(await call(key, 'unshare_issue', { issueId })).toMatchObject({ status: 204 });
    expect((await anonymous.share.issue({ token }).get()).status).toBe(404);
    expect(await call(key, 'unshare_view', { viewId: view.data.id })).toMatchObject({
      status: 204,
    });
    expect(await call(key, 'revoke_project_shares', { projectKey })).toMatchObject({
      status: 200,
      data: { revoked: 1 },
    });
    expect(await call(key, 'unshare_document', { documentId: doc.data.id })).toMatchObject({
      status: 204,
    });
    expect(await call(key, 'list_project_shares', { projectKey })).toMatchObject({
      data: { issues: [], views: [], documents: [] },
    });
  });

  it('refuses sharing to a member without the permission and hides page titles', async () => {
    const { api, key, issueId, identifier } = await setup();
    const doc = await call(key, 'create_document', {
      projectKey: 'MKT',
      title: 'Secret plan',
      content: `Ship ${identifier} first.`,
    });
    await call(key, 'share_document', { documentId: doc.data.id, includeIssues: true });
    const reader = await createRole(api, 'MKT', {
      name: 'Reader',
      permissions: { work_items: { read: true } },
    });
    const { key: readerKey } = await addMember(api, reader.data!.id);

    expect(await call(readerKey, 'share_issue', { issueId })).toMatchObject({
      isError: true,
      status: 403,
    });
    expect(
      await call(readerKey, 'list_document_access_candidates', { projectKey: 'MKT' }),
    ).toMatchObject({ isError: true, status: 403 });
    expect(await call(readerKey, 'list_issue_shared_documents', { issueId })).toMatchObject({
      status: 200,
      data: [],
    });
    expect(await call(readerKey, 'revoke_project_shares', { projectKey: 'MKT' })).toMatchObject({
      status: 200,
      data: { revoked: 0 },
    });
    expect(
      (await call(key, 'list_project_shares', { projectKey: 'MKT' })).data.documents,
    ).toHaveLength(1);
  });

  it('refuses the tools for a project MCP does not reach', async () => {
    const { api, key, teamId, projectId, issueId } = await setup();
    await call(key, 'share_issue', { issueId });
    await api.teams({ teamId }).mcp.patch({ projects: [{ projectId, enabled: false }] });

    for (const [name, args] of [
      ['share_issue', { issueId }],
      ['unshare_issue', { issueId }],
      ['list_issue_shared_documents', { issueId }],
      ['list_project_shares', { projectKey: 'MKT' }],
      ['revoke_project_shares', { projectKey: 'MKT' }],
      ['list_mention_candidates', { projectKey: 'MKT', place: 'comment' }],
      ['list_document_access_candidates', { projectKey: 'MKT' }],
      ['list_note_board_access_candidates', { projectKey: 'MKT' }],
      ['list_document_threads_for_you', { projectKey: 'MKT' }],
    ] as const) {
      expect(await call(key, name, args)).toMatchObject({ isError: true, status: 403 });
    }
    expect((await api.projects({ projectKey: 'MKT' }).shares.get()).data!.issues).toHaveLength(1);
  });
});
