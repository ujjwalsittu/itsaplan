import { Elysia } from 'elysia';
import { authContext } from '#shared/auth-context';
import { guards } from '#shared/guards';
import { projectsWithPermission } from '#shared/access';
import { runsTeam } from '#modules/teams/service';
import { commonErrors, errors } from '#shared/responses';
import { mcpTool } from '#mcp/generate';
import { teamParams } from '#modules/teams/model';
import { workspaceParams } from '#modules/workspaces/model';
import { analyticsQuery, workspaceAnalyticsQuery } from '#modules/agents/core/model';
import { bothProjectIds, requestProjectIds } from '#modules/agents/queue/service';
import {
  onlyProjects,
  queryProjectIds,
  workspaceScope,
} from '#modules/agents/core/runtime/analytics';
import { AgentAnalyticsExtrasResponse } from './model';
import { getAgentAnalyticsExtras } from './service';

const DEFAULT_DAYS = 30;

// The extra panels of the agent dashboards, read under the guard and scope of
// GET /teams/:teamId/agent-analytics and GET /workspaces/:workspaceId/agent-analytics.
export const agentAnalyticsExtrasRoutes = new Elysia({
  name: 'agent-analytics-extras',
  detail: { tags: ['AI Agents'] },
})
  .use(authContext)
  .use(guards)
  .get(
    '/teams/:teamId/agent-analytics/extras',
    async ({ membership, query, request }) => {
      const readable = await projectsWithPermission(membership, 'agent_usage', 'read');
      const reachable = await requestProjectIds({ teamId: membership.teamId }, request.headers);
      // The scope of GET /teams/:teamId/agent-analytics in modules/agents/core/index.ts.
      const scope = {
        teamIds: [membership.teamId],
        projectIds: bothProjectIds(readable ?? undefined, reachable) ?? null,
      };
      return getAgentAnalyticsExtras(
        onlyProjects(scope, queryProjectIds(query.projectIds)),
        query.days ?? DEFAULT_DAYS,
        runsTeam(membership.role) ? undefined : membership.userId,
      );
    },
    {
      params: teamParams,
      query: analyticsQuery,
      teamPermission: ['agent_usage', 'read'],
      response: { 200: AgentAnalyticsExtrasResponse, ...commonErrors },
      detail: {
        summary: 'Read the extra agent dashboard panels of a team',
        description:
          'Runs, tokens and model cost of the agents of the team over the last `days` days, ' +
          'by the person each run works for, by what started it and by schedule, with the ' +
          'tools called and the median and 95th percentile run time per day. A chat run counts ' +
          'for its person only to an owner or a manager of the team and to the person who ' +
          'chatted. Read for the same projects as get_team_agent_analytics; `projectIds` ' +
          'narrows it. Over MCP it counts only the projects open to MCP.',
        ...mcpTool('get_team_agent_analytics_extras'),
      },
    },
  )
  .get(
    '/workspaces/:workspaceId/agent-analytics/extras',
    async ({ standing, query, request }) => {
      const reachable = await requestProjectIds(
        { workspaceId: standing.workspaceId },
        request.headers,
      );
      return getAgentAnalyticsExtras(
        { ...(await workspaceScope(standing.workspaceId)), projectIds: reachable ?? null },
        query.days ?? DEFAULT_DAYS,
      );
    },
    {
      workspaceManager: true,
      params: workspaceParams,
      query: workspaceAnalyticsQuery,
      response: { 200: AgentAnalyticsExtrasResponse, ...errors(400, 401, 404) },
      detail: {
        summary: 'Read the extra agent dashboard panels of a workspace',
        description:
          'The panels of get_team_agent_analytics_extras over every team of a workspace you ' +
          'manage (owner or admin). Over MCP it counts only the projects open to MCP.',
        ...mcpTool('get_workspace_agent_analytics_extras'),
      },
    },
  );
