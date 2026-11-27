import { Elysia, t } from 'elysia';
import { mcpTool } from '#mcp/generate';
import { noContent } from '#shared/http';
import { guards, entityGuard, requiresPermission } from '#shared/guards';
import { authContext } from '#shared/auth-context';
import { readableProjectIds, requireUser } from '#shared/access';
import { boundProjectId, isMcpRequest } from '#shared/mcp-request';
import { accessErrors, commonErrors, errors } from '#shared/responses';
import {
  BlockedRowResponse,
  BriefResponse,
  BriefSeenResponse,
  BriefSummaryResponse,
  DecisionResponse,
  ProjectHealthRowResponse,
  ProjectUpdateResponse,
  WaitingResponse,
  answerDecisionBody,
  askDecisionBody,
  createProjectUpdateBody,
  projectUpdateIdParams,
  updateProjectUpdateBody,
  decisionIdParams,
  decisionListQuery,
  issueIdParams,
  setWaitingBody,
} from './model';
import {
  answerDecision,
  askDecision,
  getDecisionProjectId,
  listIssueDecisions,
  listMyDecisions,
  withdrawDecision,
} from './decisions';
import { clearWaiting, getIssueProjectId, getWaiting, setWaiting } from './waiting';
import { blockedIssues } from './blocked';
import {
  createProjectUpdate,
  deleteProjectUpdate,
  editProjectUpdate,
  getProjectUpdateProjectId,
  listProjectUpdates,
  projectHealthRows,
} from './project-updates';
import { briefFor, markBriefSeen } from './brief';
import { summarize } from './brief-summary';

// The projects the caller may read, narrowed to the one an agent run is bound to.
async function readableIds(userId: string, headers: Headers): Promise<number[]> {
  const ids = await readableProjectIds(userId, [['work_items', 'read']], {
    mcpOnly: isMcpRequest(headers),
  });
  const bound = boundProjectId(headers);
  return ids.filter((id) => bound == null || id === bound);
}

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
    decisionGuard: entityGuard('work_items', 'Decision not found', (p) =>
      getDecisionProjectId(Number(p.decisionId)),
    ),
    updateGuard: entityGuard('work_items', 'Project update not found', (p) =>
      getProjectUpdateProjectId(Number(p.updateId)),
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
      return blockedIssues(await readableIds(requireUser(user).id, request.headers));
    },
    {
      response: { 200: t.Array(BlockedRowResponse), ...errors(400, 401) },
      detail: {
        summary: 'List blocked issues',
        description:
          'The open issues of all projects you can read that are held up: by an unfinished ' +
          'blocker, by a person or thing they wait on, or by no activity for 7 days while in ' +
          'progress. Each row lists its reasons. At most 200 rows. In an agent run, lists only the ' +
          'run’s project.',
        ...requiresPermission(['work_items', 'read']),
        ...mcpTool('list_blocked_issues'),
      },
    },
  )

  .get(
    '/issues/:issueId/decisions',
    ({ params, query }) => listIssueDecisions(params.issueId, query.status),
    {
      params: issueIdParams,
      query: decisionListQuery,
      issueGuard: 'read',
      response: { 200: t.Array(DecisionResponse), ...commonErrors },
      detail: {
        summary: 'List the decisions asked on an issue',
        description:
          'The latest 100 decision requests of an issue, newest first. Filter by status.',
        ...mcpTool('list_issue_decisions'),
      },
    },
  )

  .post(
    '/issues/:issueId/decisions',
    async ({ params, body, user, projectId, set }) => {
      const decision = await askDecision({
        issueId: params.issueId,
        projectId,
        askedByUserId: requireUser(user).id,
        askedUserId: body.askedUserId,
        question: body.question,
        options: body.options,
      });
      set.status = 201;
      return decision;
    },
    {
      params: issueIdParams,
      body: askDecisionBody,
      issueGuard: 'edit',
      response: { 201: DecisionResponse, ...commonErrors },
      detail: {
        summary: 'Ask a member for a decision',
        description:
          'Ask a human member of the project a question the issue needs answered. With options ' +
          'the answer must be one of them; without, it is free text. The member is notified. ' +
          'At most 20 of your decisions to one member are open at a time.',
        ...mcpTool('ask_decision'),
      },
    },
  )

  .post(
    '/decisions/:decisionId/answer',
    ({ params, body, user }) =>
      answerDecision(params.decisionId, requireUser(user).id, body.answer),
    {
      params: decisionIdParams,
      body: answerDecisionBody,
      decisionGuard: 'read',
      response: { 200: DecisionResponse, ...commonErrors, ...errors(409) },
      detail: {
        summary: 'Answer a decision',
        description:
          'Only the asked member can answer, once. The answer is posted as a comment on the issue.',
        ...mcpTool('answer_decision'),
      },
    },
  )

  .post(
    '/decisions/:decisionId/withdraw',
    ({ params, user }) => withdrawDecision(params.decisionId, requireUser(user).id),
    {
      params: decisionIdParams,
      decisionGuard: 'read',
      response: { 200: DecisionResponse, ...accessErrors, ...errors(409) },
      detail: {
        summary: 'Withdraw a decision',
        description: 'The asker or the asked member withdraws an open decision.',
        ...mcpTool('withdraw_decision'),
      },
    },
  )

  .get(
    '/decisions',
    async ({ user, request, query }) => {
      const userId = requireUser(user).id;
      return listMyDecisions(userId, await readableIds(userId, request.headers), query.status);
    },
    {
      query: decisionListQuery,
      response: { 200: t.Array(DecisionResponse), ...errors(400, 401) },
      detail: {
        summary: 'List decisions asked of you',
        description:
          'The latest 100 decision requests asked of you in projects you can read, newest first. Open ones by ' +
          'default. In an agent run, lists only the run’s project.',
        ...requiresPermission(['work_items', 'read']),
        ...mcpTool('list_my_decisions'),
      },
    },
  )
  .get('/projects/:projectKey/updates', ({ project }) => listProjectUpdates(project.id), {
    permission: ['work_items', 'read'],
    response: { 200: t.Array(ProjectUpdateResponse), ...accessErrors },
    detail: {
      summary: 'List project updates',
      description: 'The latest 100 status updates of a project, newest first.',
      ...mcpTool('list_project_updates'),
    },
  })

  .post(
    '/projects/:projectKey/updates',
    async ({ project, body, user, set }) => {
      const update = await createProjectUpdate(project.id, requireUser(user).id, body);
      set.status = 201;
      return update;
    },
    {
      body: createProjectUpdateBody,
      permission: ['work_items', 'edit'],
      response: { 201: ProjectUpdateResponse, ...commonErrors },
      detail: {
        summary: 'Post a project update',
        description: 'Post a status update: the health (on_track, at_risk, off_track) and a note.',
        ...mcpTool('create_project_update'),
      },
    },
  )

  .patch(
    '/project-updates/:updateId',
    ({ params, body, user, projectId }) =>
      editProjectUpdate(params.updateId, projectId, user, body),
    {
      params: projectUpdateIdParams,
      body: updateProjectUpdateBody,
      updateGuard: 'edit',
      response: { 200: ProjectUpdateResponse, ...commonErrors },
      detail: {
        summary: 'Edit a project update',
        description:
          'Change the health or the note of an update. Only its author, or an owner of the ' +
          'project or its team, can. Nobody is notified again.',
        ...mcpTool('update_project_update'),
      },
    },
  )

  .delete(
    '/project-updates/:updateId',
    async ({ params, user, projectId }) => {
      await deleteProjectUpdate(params.updateId, projectId, user);
      return noContent();
    },
    {
      params: projectUpdateIdParams,
      updateGuard: 'edit',
      response: { 204: t.Void(), ...accessErrors },
      detail: {
        summary: 'Delete a project update',
        description:
          'Remove an update. Only its author, or an owner of the project or its team, can.',
        ...mcpTool('delete_project_update'),
      },
    },
  )

  .get(
    '/projects/:projectKey/health',
    async ({ project }) => (await projectHealthRows([project.id]))[0]!,
    {
      permission: ['work_items', 'read'],
      response: { 200: ProjectHealthRowResponse, ...accessErrors },
      detail: {
        summary: 'Get project health',
        description:
          'The health of a project, its latest update and the projected finish date, the same ' +
          'one the burnup chart shows. Without an update the health compares the progress with ' +
          'the time to the latest target of the open milestones.',
        ...mcpTool('get_project_health'),
      },
    },
  )

  .get(
    '/brief',
    async ({ user, request }) => {
      const userId = requireUser(user).id;
      return briefFor(userId, {
        projectIds: await readableIds(userId, request.headers),
        now: new Date(),
      });
    },
    {
      response: { 200: BriefResponse, ...errors(400, 401) },
      detail: {
        summary: 'Get your brief',
        description:
          'What needs you and what changed since your last visit (at most 7 days back, a day ' +
          'before the first), over all projects you can read: issues that need you (a decision ' +
          'asked of you, an unread mention, an assignment), blocked issues, issues finished, ' +
          'milestones due within 7 days and project health. In an agent run, covers only the ' +
          'run’s project.',
        ...requiresPermission(['work_items', 'read']),
        ...mcpTool('get_brief'),
      },
    },
  )

  .get(
    '/brief/summary',
    async ({ user, request }) => {
      const userId = requireUser(user).id;
      const brief = await briefFor(userId, {
        projectIds: await readableIds(userId, request.headers),
        now: new Date(),
      });
      return summarize(userId, brief);
    },
    {
      response: { 200: BriefSummaryResponse, ...errors(400, 401) },
      detail: {
        summary: 'Get the summary of your brief',
        description:
          'A few sentences on your brief, written by the agent chosen in your preferences, and ' +
          'the issue identifiers it names. Nulls when no agent is chosen or the model fails.',
        ...requiresPermission(['work_items', 'read']),
        ...mcpTool('get_brief_summary', { openWorldHint: true }),
      },
    },
  )

  .post('/brief/seen', ({ user }) => markBriefSeen(requireUser(user).id), {
    response: { 200: BriefSeenResponse, ...errors(401) },
    detail: {
      summary: 'Mark your brief as seen',
      description:
        'Mark your brief as seen: the next brief, here and in the web app, lists what changed ' +
        'after now.',
      ...mcpTool('mark_brief_seen'),
    },
  });
