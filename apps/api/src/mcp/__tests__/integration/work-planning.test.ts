import { beforeEach, describe, expect, it } from 'bun:test';
import { auth } from '@repo/auth';
import { authedApi, createProject, type Api } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { mcpRpc } from '#tests/helpers/mcp';
import { createRole } from '#tests/helpers/roles';

// The bulk, planning and view tools, called the way a client calls them: POST /mcp with an
// API key. Each call runs through the route's own guard.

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
  return (await auth.api.createApiKey({ body: { userId, name: 'work-planning' } })).key;
}

async function addMember(asOwner: Api, roleId?: number) {
  const user = await signUpTestUser();
  const invite = await asOwner
    .projects({ projectKey: 'MKT' })
    .invites.post({ email: user.email, role: 'member', roleId });
  await authedApi(user.cookie).invites({ token: invite.data!.token }).accept.post();
  return { userId: user.userId, key: await keyOf(user.userId) };
}

async function setup() {
  const owner = await signUpTestUser();
  const api = authedApi(owner.cookie);
  const created = await createProject(api, { key: 'MKT', name: 'Marketing' });
  const projectId = created.data!.id;
  const teamId = created.data!.teamId;
  const columnId = (await api.projects({ projectKey: 'MKT' }).get()).data!.columns[0].id;
  const key = await keyOf(owner.userId);
  const issue = async (title: string, extra: Record<string, unknown> = {}) => {
    const res = await call(key, 'create_issue', { projectKey: 'MKT', columnId, title, ...extra });
    expect(res.status).toBe(201);
    return res.data.id as number;
  };
  return { owner, api, key, projectId, teamId, columnId, issue };
}

const NEW_TOOLS = [
  'bulk_update_issues',
  'bulk_add_issue_labels',
  'bulk_archive_issues',
  'bulk_delete_issues',
  'list_archived_issues',
  'list_issue_subtree',
  'list_checklists',
  'list_issue_cycles',
  'get_issue_timeline',
  'list_issue_timeline_activity',
  'list_issue_activity_grouped',
  'count_issue_activity',
  'apply_quick_action',
  'list_issue_linkable_pull_requests',
  'list_issue_repository_branches',
  'link_issue_pull_request',
  'create_issue_pull_request',
  'unlink_issue_development',
  'list_issue_agent_runs',
  'get_issue_agent_run_trace',
  'watch_issue',
  'unwatch_issue',
  'favorite_view',
  'unfavorite_view',
  'hide_view',
  'show_view',
  'arrange_view_tab_row',
  'reset_view_tab_row',
  'list_favorite_initiatives',
  'list_initiative_options',
  'count_initiatives',
  'search_initiatives_all_projects',
  'favorite_initiative',
  'unfavorite_initiative',
  'delete_initiative_attachment',
  'list_cycle_options',
  'list_completed_cycles',
  'list_milestone_options',
  'list_module_options',
  'list_quick_actions',
];

async function disableMcp(api: Api, teamId: number, projectId: number) {
  await api.teams({ teamId }).mcp.patch({ projects: [{ projectId, enabled: false }] });
}

describe('MCP bulk, planning and view tools', () => {
  beforeEach(resetDb);

  it('lists every new tool, with bulk delete marked destructive', async () => {
    const { key } = await setup();
    const { tools } = await mcpRpc(key, 'tools/list');
    const names = tools.map((tool: { name: string }) => tool.name);
    expect(names).toEqual(expect.arrayContaining(NEW_TOOLS));
    const bulkDelete = tools.find((tool: { name: string }) => tool.name === 'bulk_delete_issues');
    expect(bulkDelete.annotations).toMatchObject({ destructiveHint: true });
    const unwatch = tools.find((tool: { name: string }) => tool.name === 'unwatch_issue');
    expect(unwatch.annotations).toMatchObject({ destructiveHint: false });
  });

  it('updates, labels, archives and deletes issues in bulk', async () => {
    const { key, issue } = await setup();
    const projectKey = 'MKT';
    const ids = [await issue('One'), await issue('Two'), await issue('Three')];
    const child = await issue('Child', { parentId: ids[2] });

    expect(
      await call(key, 'bulk_update_issues', { projectKey, ids, patch: { priority: 'high' } }),
    ).toMatchObject({ status: 200, data: { updated: 3 } });
    const label = await call(key, 'create_label', { projectKey, name: 'Bug' });
    expect(
      await call(key, 'bulk_add_issue_labels', { projectKey, ids, add: [label.data.id] }),
    ).toMatchObject({ status: 200, data: { updated: 3 } });
    expect(await call(key, 'get_issue', { issueId: ids[0] })).toMatchObject({
      data: { priority: 'high', labelIds: [label.data.id] },
    });

    expect(await call(key, 'list_issue_subtree', { projectKey, ids: ids.join(',') })).toMatchObject(
      { status: 200, data: [{ id: child }] },
    );

    expect(await call(key, 'bulk_archive_issues', { projectKey, ids: [ids[0]] })).toMatchObject({
      status: 200,
      data: { archived: 1 },
    });
    const archived = await call(key, 'list_archived_issues', { projectKey });
    expect(archived).toMatchObject({ status: 200, data: [{ id: ids[0] }] });

    expect(
      await call(key, 'bulk_delete_issues', { projectKey, ids: [ids[2]], subtasks: 'cascade' }),
    ).toMatchObject({ status: 200, data: { deleted: 1 } });
    expect(await call(key, 'get_issue', { issueId: child })).toMatchObject({
      isError: true,
      status: 404,
    });
  });

  it('runs a quick action on an issue', async () => {
    const { key, issue } = await setup();
    const issueId = await issue('Task');
    const created = await call(key, 'create_action', {
      projectKey: 'MKT',
      name: 'Escalate',
      effect: { priority: 'urgent' },
    });
    expect(created.status).toBe(201);

    const quick = await call(key, 'list_quick_actions', { projectKey: 'MKT' });
    expect(quick).toMatchObject({ status: 200, data: [{ id: created.data.id }] });
    const applied = await call(key, 'apply_quick_action', {
      issueId,
      actionId: created.data.id,
      effect: quick.data[0].effect,
    });
    expect(applied).toMatchObject({ status: 200, data: { id: issueId, priority: 'urgent' } });

    const stale = await call(key, 'apply_quick_action', {
      issueId,
      actionId: created.data.id,
      effect: { priority: 'low' },
    });
    expect(stale).toMatchObject({ isError: true, status: 409 });
  });

  it('reads the issue checklists, cycles, timeline, feed and agent runs', async () => {
    const { key, issue } = await setup();
    const issueId = await issue('Task');
    await call(key, 'create_checklist', { issueId, title: 'Steps' });
    await call(key, 'add_comment', { issueId, body: 'Looks good' });

    expect(await call(key, 'list_checklists', { issueId })).toMatchObject({
      status: 200,
      data: [{ title: 'Steps' }],
    });
    expect(await call(key, 'list_issue_cycles', { issueId })).toMatchObject({
      status: 200,
      data: [],
    });
    const timeline = await call(key, 'get_issue_timeline', { issueId });
    expect(timeline.status).toBe(200);
    expect(timeline.data.length).toBeGreaterThan(0);
    const items = await call(key, 'list_issue_timeline_activity', {
      issueId,
      from: new Date(Date.now() - 60_000).toISOString(),
    });
    expect(items.status).toBe(200);
    expect(items.data.length).toBeGreaterThan(0);
    expect(await call(key, 'count_issue_activity', { issueId })).toMatchObject({
      status: 200,
      data: { comments: 1 },
    });
    const grouped = await call(key, 'list_issue_activity_grouped', { issueId });
    expect(grouped).toMatchObject({ status: 200, data: { nextCursor: null } });

    expect(await call(key, 'list_issue_agent_runs', { issueId })).toMatchObject({
      status: 200,
      data: { items: [], nextCursor: null },
    });
    expect(await call(key, 'get_issue_agent_run_trace', { issueId, runId: 999999 })).toMatchObject({
      isError: true,
      status: 404,
    });
  });

  it('watches and unwatches an issue as the caller', async () => {
    const { key, api, issue } = await setup();
    const issueId = await issue('Task');
    const { userId: memberId, key: memberKey } = await addMember(api);

    const watched = await call(memberKey, 'watch_issue', { issueId });
    expect(watched.status).toBe(200);
    expect(watched.data.map((w: { userId: string }) => w.userId)).toContain(memberId);
    const unwatched = await call(memberKey, 'unwatch_issue', { issueId });
    expect(unwatched.status).toBe(200);
    expect(unwatched.data.map((w: { userId: string }) => w.userId)).not.toContain(memberId);
    expect((await call(key, 'get_issue', { issueId })).status).toBe(200);
  });

  it('answers the development tools for a repository the project does not have', async () => {
    const { key, issue } = await setup();
    const issueId = await issue('Task');
    for (const [name, args] of [
      ['list_issue_linkable_pull_requests', { issueId, repositoryId: 999999 }],
      ['list_issue_repository_branches', { issueId, repositoryId: 999999 }],
      ['link_issue_pull_request', { issueId, repositoryId: 999999, number: 1 }],
      [
        'create_issue_pull_request',
        {
          issueId,
          repositoryId: 999999,
          sourceBranch: 'a',
          targetBranch: 'b',
          title: 'PR',
          description: '',
          draft: false,
        },
      ],
      ['unlink_issue_development', { issueId, linkId: 999999 }],
    ] as const) {
      expect(await call(key, name, args)).toMatchObject({ isError: true, status: 404 });
    }
  });

  it('marks views as favorite and hidden and arranges the tab row', async () => {
    const { key } = await setup();
    const projectKey = 'MKT';
    const view = await call(key, 'create_view', { projectKey, name: 'Mine' });
    const viewId = view.data.id;

    expect(await call(key, 'favorite_view', { viewId })).toMatchObject({ status: 204 });
    expect(await call(key, 'hide_view', { viewId })).toMatchObject({ status: 204 });
    expect(await call(key, 'list_views', { projectKey })).toMatchObject({
      data: [{ id: viewId, favorite: true, hidden: true }],
    });
    expect(await call(key, 'show_view', { viewId })).toMatchObject({ status: 204 });
    expect(await call(key, 'unfavorite_view', { viewId })).toMatchObject({ status: 204 });
    expect(await call(key, 'list_views', { projectKey })).toMatchObject({
      data: [{ id: viewId, favorite: false, hidden: false }],
    });

    expect(
      await call(key, 'arrange_view_tab_row', { projectKey, orderedIds: [viewId] }),
    ).toMatchObject({ status: 200, data: [{ id: viewId }] });
    expect(await call(key, 'reset_view_tab_row', { projectKey })).toMatchObject({
      status: 200,
      data: [{ id: viewId }],
    });
  });

  it('reads and marks initiatives and deletes an attachment', async () => {
    const { key, api } = await setup();
    const projectKey = 'MKT';
    const created = await call(key, 'create_initiative', { projectKey, title: 'Launch' });
    const initiativeId = created.data.id;

    expect(await call(key, 'favorite_initiative', { initiativeId })).toMatchObject({
      status: 204,
    });
    expect(await call(key, 'list_favorite_initiatives', { projectKey })).toMatchObject({
      status: 200,
      data: [{ id: initiativeId }],
    });
    expect(await call(key, 'unfavorite_initiative', { initiativeId })).toMatchObject({
      status: 204,
    });
    expect(await call(key, 'list_favorite_initiatives', { projectKey })).toMatchObject({
      data: [],
    });
    expect(await call(key, 'list_initiative_options', { projectKey })).toMatchObject({
      status: 200,
      data: [{ id: initiativeId, title: 'Launch' }],
    });
    expect(await call(key, 'count_initiatives', { projectKey })).toMatchObject({
      status: 200,
      data: { total: 1 },
    });
    expect(await call(key, 'search_initiatives_all_projects', { q: 'laun' })).toMatchObject({
      status: 200,
      data: [{ id: initiativeId }],
    });

    const upload = await api
      .initiatives({ initiativeId })
      .attachments.post({ file: new File(['notes'], 'notes.txt', { type: 'text/plain' }) });
    const publicId = upload.data!.id;
    expect(await call(key, 'delete_initiative_attachment', { publicId })).toMatchObject({
      status: 204,
    });
    expect(await call(key, 'list_initiative_attachments', { initiativeId })).toMatchObject({
      data: [],
    });
  });

  it('lists the cycle, milestone and module options and the completed cycles', async () => {
    const { key } = await setup();
    const projectKey = 'MKT';
    const cycle = await call(key, 'create_cycle', {
      projectKey,
      name: 'Sprint 1',
      startDate: '2026-12-01',
      endDate: '2026-12-14',
    });
    const milestone = await call(key, 'create_milestone', { projectKey, title: 'Beta' });
    const mod = await call(key, 'create_module', { projectKey, name: 'Billing' });

    expect(await call(key, 'list_cycle_options', { projectKey })).toMatchObject({
      status: 200,
      data: [{ id: cycle.data.id, name: 'Sprint 1' }],
    });
    expect(await call(key, 'list_completed_cycles', { projectKey })).toMatchObject({
      status: 200,
      data: { items: [], total: 0 },
    });
    expect(await call(key, 'list_milestone_options', { projectKey })).toMatchObject({
      status: 200,
      data: [{ id: milestone.data.id, title: 'Beta' }],
    });
    expect(await call(key, 'list_module_options', { projectKey })).toMatchObject({
      status: 200,
      data: [{ id: mod.data.id, name: 'Billing' }],
    });
  });

  it('refuses a member without the permission', async () => {
    const { api, issue } = await setup();
    const issueId = await issue('Task');
    const reader = await createRole(api, 'MKT', {
      name: 'Reader',
      permissions: { work_items: { read: true } },
    });
    const { key: readerKey } = await addMember(api, reader.data!.id);
    for (const [name, args] of [
      ['bulk_delete_issues', { projectKey: 'MKT', ids: [issueId] }],
      ['bulk_update_issues', { projectKey: 'MKT', ids: [issueId], patch: { priority: 'low' } }],
      ['list_issue_agent_runs', { issueId }],
    ] as const) {
      expect(await call(readerKey, name, args)).toMatchObject({ isError: true, status: 403 });
    }
    expect((await call(readerKey, 'get_issue', { issueId })).status).toBe(200);
  });

  it('refuses the tools for a project MCP does not reach', async () => {
    const { key, api, teamId, projectId, issue } = await setup();
    const issueId = await issue('Task');
    const view = await call(key, 'create_view', { projectKey: 'MKT', name: 'Mine' });
    const initiative = await call(key, 'create_initiative', { projectKey: 'MKT', title: 'Launch' });
    await disableMcp(api, teamId, projectId);

    for (const [name, args] of [
      ['bulk_update_issues', { projectKey: 'MKT', ids: [issueId], patch: { priority: 'low' } }],
      ['bulk_delete_issues', { projectKey: 'MKT', ids: [issueId] }],
      ['list_archived_issues', { projectKey: 'MKT' }],
      ['list_checklists', { issueId }],
      ['get_issue_timeline', { issueId }],
      ['list_issue_agent_runs', { issueId }],
      ['watch_issue', { issueId }],
      ['unlink_issue_development', { issueId, linkId: 1 }],
      ['favorite_view', { viewId: view.data.id }],
      ['arrange_view_tab_row', { projectKey: 'MKT', orderedIds: [view.data.id] }],
      ['favorite_initiative', { initiativeId: initiative.data.id }],
      ['list_cycle_options', { projectKey: 'MKT' }],
      ['list_quick_actions', { projectKey: 'MKT' }],
    ] as const) {
      expect(await call(key, name, args)).toMatchObject({ isError: true, status: 403 });
    }
    expect(await call(key, 'search_initiatives_all_projects', { q: 'Launch' })).toMatchObject({
      status: 200,
      data: [],
    });
    expect((await api.issues({ issueId }).get()).status).toBe(200);
  });

  it('refuses a request bound to another project', async () => {
    const { owner, api, key, issue } = await setup();
    const issueId = await issue('Task');
    await call(key, 'create_initiative', { projectKey: 'MKT', title: 'Launch' });
    const other = await createProject(api, { key: 'OPS', name: 'Ops' });
    const bound = authedApi(owner.cookie, { 'x-agent-project': String(other.data!.id) });
    expect((await bound.issues({ issueId }).checklists.get()).status).toBe(403);
    expect((await bound.issues({ issueId }).watch.post()).status).toBe(403);
    expect((await bound.initiatives.search.get({ query: { q: 'Launch' } })).data).toEqual([]);
    expect(
      (await authedApi(owner.cookie).initiatives.search.get({ query: { q: 'Launch' } })).data,
    ).toHaveLength(1);
  });
});
