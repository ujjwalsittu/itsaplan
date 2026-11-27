import { Elysia, t } from 'elysia';
import { mcpTool } from '#mcp/generate';
import { noContent } from '#shared/http';
import { guards, entityGuard, requiresPermission } from '#shared/guards';
import { authContext } from '#shared/auth-context';
import { readableProjectIds, requireUser } from '#shared/access';
import { boundProjectId, isMcpRequest } from '#shared/mcp-request';
import { HttpError } from '#shared/lib';
import { accessErrors, commonErrors, errors } from '#shared/responses';
import {
  CrossProjectMilestoneListResponse,
  MilestoneListResponse,
  MilestoneOptionListResponse,
  MilestoneResponse,
  createMilestoneBody,
  listMilestonesQuery,
  milestoneParams,
  updateMilestoneBody,
} from './model';
import {
  listMilestones,
  listMilestonesInProjects,
  getMilestone,
  getMilestoneProjectId,
  createMilestone,
  updateMilestone,
  deleteMilestone,
} from './service';

export const milestoneRoutes = new Elysia({
  name: 'milestones',
  detail: { tags: ['Milestones'] },
})
  .use(authContext)
  .use(guards)
  // Guard for routes that address a milestone by its own id (no :projectKey in the
  // path). Set `milestone: "<action>"` in the route options.
  .macro({
    milestone: entityGuard(
      'cycles',
      'Milestone not found',
      (p) => getMilestoneProjectId(Number(p.milestoneId)),
      'milestones',
    ),
  })

  .get(
    '/projects/:projectKey/milestones',
    ({ project, query }) => listMilestones(project.id, query.search),
    {
      query: listMilestonesQuery,
      permission: ['cycles', 'read'],
      feature: 'milestones',
      response: { 200: MilestoneListResponse, ...commonErrors },
      detail: {
        summary: 'List milestones',
        description: "List a project's milestones in position order.",
        ...mcpTool('list_milestones'),
      },
    },
  )

  // Fills the milestone picker on an issue. Read under work items: planning an issue
  // needs the titles, not the milestone pages the `cycles` resource gates.
  .get(
    '/projects/:projectKey/milestones/options',
    async ({ project }) => {
      const milestones = await listMilestones(project.id);
      return milestones.map((m) => ({ id: m.id, title: m.title, targetDate: m.targetDate }));
    },
    {
      permission: ['work_items', 'read'],
      feature: 'milestones',
      response: { 200: MilestoneOptionListResponse, ...accessErrors },
      detail: {
        summary: 'List milestone options',
        description:
          'The milestones an issue can count toward: id, title and target date. Needs only ' +
          'work_items read.',
        ...mcpTool('list_milestone_options'),
      },
    },
  )

  .post(
    '/projects/:projectKey/milestones',
    async ({ project, body, set }) => {
      set.status = 201;
      return createMilestone(project.id, body);
    },
    {
      body: createMilestoneBody,
      permission: ['cycles', 'create'],
      feature: 'milestones',
      response: { 201: MilestoneResponse, ...commonErrors },
      detail: {
        summary: 'Create a milestone',
        description: 'Create a milestone in a project. Issues count toward it through milestoneId.',
        ...mcpTool('create_milestone'),
      },
    },
  )

  .get(
    '/milestones',
    async ({ user, request }) => {
      const ids = await readableProjectIds(requireUser(user).id, [['cycles', 'read']], {
        mcpOnly: isMcpRequest(request.headers),
      });
      const bound = boundProjectId(request.headers);
      return listMilestonesInProjects(ids.filter((id) => bound == null || id === bound));
    },
    {
      response: { 200: CrossProjectMilestoneListResponse, ...errors(400, 401) },
      detail: {
        summary: 'List milestones in all projects',
        description:
          'List the milestones of all projects where you can read milestones. Each milestone ' +
          'names its project. For one project, use list_milestones. In an agent run, lists ' +
          "only the run's project.",
        ...requiresPermission(['cycles', 'read']),
        ...mcpTool('list_milestones_all_projects'),
      },
    },
  )

  .get(
    '/milestones/:milestoneId',
    async ({ params }) => {
      const found = await getMilestone(params.milestoneId);
      if (!found) throw new HttpError(404, 'Milestone not found');
      return found;
    },
    {
      params: milestoneParams,
      milestone: 'read',
      response: { 200: MilestoneResponse, ...commonErrors },
      detail: {
        summary: 'Get a milestone',
        description: 'Get a milestone by id.',
        ...mcpTool('get_milestone'),
      },
    },
  )

  .patch(
    '/milestones/:milestoneId',
    async ({ params, body }) => {
      const updated = await updateMilestone(params.milestoneId, body);
      if (!updated) throw new HttpError(404, 'Milestone not found');
      return updated;
    },
    {
      params: milestoneParams,
      body: updateMilestoneBody,
      milestone: 'edit',
      response: { 200: MilestoneResponse, ...commonErrors },
      detail: {
        summary: 'Update a milestone',
        description: 'Update a milestone. position moves it in the list; lower comes first.',
        ...mcpTool('update_milestone'),
      },
    },
  )

  .delete(
    '/milestones/:milestoneId',
    async ({ params }) => {
      await deleteMilestone(params.milestoneId);
      return noContent();
    },
    {
      params: milestoneParams,
      milestone: 'delete',
      response: { 204: t.Void(), ...commonErrors },
      detail: {
        summary: 'Delete a milestone',
        description: 'Delete a milestone. Its issues stay, with no milestone.',
        ...mcpTool('delete_milestone', { destructiveHint: true }),
      },
    },
  );
