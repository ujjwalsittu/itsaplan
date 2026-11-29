import { Elysia } from 'elysia';
import { authContext } from '#shared/auth-context';
import { guards } from '#shared/guards';
import { errors } from '#shared/responses';
import { mcpTool } from '#mcp/generate';
import { requestProjectIds } from '#modules/agents/queue/service';
import { WorkspaceDashboardResponse, dashboardParams, dashboardQuery } from './model';
import { getWorkspaceDashboard } from './service';

const DEFAULT_DAYS = 30;

// The workspace dashboard, for its owner and admins: the people who open its settings.
export const workspaceDashboardRoutes = new Elysia({
  name: 'workspace-dashboard',
  detail: { tags: ['Workspaces'] },
})
  .use(authContext)
  .use(guards)
  .get(
    '/workspaces/:workspaceId/dashboard',
    async ({ standing, query, request }) =>
      getWorkspaceDashboard(
        standing.workspaceId,
        query.days ?? DEFAULT_DAYS,
        await requestProjectIds({ workspaceId: standing.workspaceId }, request.headers),
      ),
    {
      workspaceManager: true,
      params: dashboardParams,
      query: dashboardQuery,
      response: { 200: WorkspaceDashboardResponse, ...errors(400, 401, 404) },
      detail: {
        summary: 'Read the workspace dashboard',
        description:
          'Activity across the teams and projects of a workspace you manage (owner or admin) ' +
          'over the last `days` days: totals, agent runs per day and the busiest agents, the ' +
          'next scheduled agent runs, time logged, issues created and completed, and the most ' +
          'active projects and teams. Archived projects are left out. Over MCP it counts only ' +
          'the projects open to MCP and leaves out the storage figure.',
        ...mcpTool('get_workspace_dashboard'),
      },
    },
  );
