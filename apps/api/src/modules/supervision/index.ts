import { Elysia, t } from 'elysia';
import { mcpTool } from '#mcp/generate';
import { noContent } from '#shared/http';
import { guards, entityGuard, requiresPermission } from '#shared/guards';
import { authContext } from '#shared/auth-context';
import { readableProjectIds, requireUser } from '#shared/access';
import { boundProjectId, isMcpRequest } from '#shared/mcp-request';
import { accessErrors, commonErrors, errors } from '#shared/responses';
import { BlockedRowResponse, WaitingResponse, issueIdParams, setWaitingBody } from './model';
import { clearWaiting, getIssueProjectId, getWaiting, setWaiting } from './waiting';
import { blockedIssues } from './blocked';

export const supervisionRoutes = new Elysia({
  name: 'supervision',
  detail: { tags: ['Supervision'] },
})
  .use(authContext)
  .use(guards)
  .macro({
    issueGuard: entityGuard('work_items', 'Issue not found', (p) =>
      getIssueProjectId(Number(p.issueId)),
    ),
  })

  .get(
    '/issues/:issueId/waiting',
    async ({ params }) => Response.json(await getWaiting(params.issueId)),
    {
      params: issueIdParams,
      issueGuard: 'read',
      response: { 200: t.Nullable(WaitingResponse), ...accessErrors },
      detail: {
        summary: 'Get what an issue waits on',
        description: 'The person or thing the issue waits on, or null when it waits on nothing.',
        ...mcpTool('get_issue_waiting'),
      },
    },
  )

  .put(
    '/issues/:issueId/waiting',
    ({ params, body, user, projectId }) =>
      setWaiting(params.issueId, projectId, requireUser(user).id, body),
    {
      params: issueIdParams,
      body: setWaitingBody,
      issueGuard: 'edit',
      response: { 200: WaitingResponse, ...commonErrors },
      detail: {
        summary: 'Set what an issue waits on',
        description:
          'Set the person (a human member of the project) or the text the issue waits on. ' +
          'Replaces the open record; an omitted field keeps its value. A person or non-empty ' +
          'text is required.',
        ...mcpTool('set_issue_waiting'),
      },
    },
  )

  .delete(
    '/issues/:issueId/waiting',
    async ({ params }) => {
      await clearWaiting(params.issueId);
      return noContent();
    },
    {
      params: issueIdParams,
      issueGuard: 'edit',
      response: { 204: t.Void(), ...accessErrors },
      detail: {
        summary: 'Clear what an issue waits on',
        description: 'Mark the issue as no longer waiting.',
        ...mcpTool('clear_issue_waiting'),
      },
    },
  )

  .get(
    '/blocked',
    async ({ user, request }) => {
      const ids = await readableProjectIds(requireUser(user).id, [['work_items', 'read']], {
        mcpOnly: isMcpRequest(request.headers),
      });
      const bound = boundProjectId(request.headers);
      return blockedIssues(
        requireUser(user).id,
        ids.filter((id) => bound == null || id === bound),
      );
    },
    {
      response: { 200: t.Array(BlockedRowResponse), ...errors(400, 401) },
      detail: {
        summary: 'List blocked issues',
        description:
          'The open issues of all projects you can read that are held up: by an unfinished ' +
          'blocker, by a person or thing they wait on, or by no activity for 7 days while in ' +
          'progress. Each row lists its reasons. In an agent run, lists only the run’s project.',
        ...requiresPermission(['work_items', 'read']),
        ...mcpTool('list_blocked_issues'),
      },
    },
  );
