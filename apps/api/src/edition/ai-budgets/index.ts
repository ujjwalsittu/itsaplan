import { Elysia, t } from 'elysia';
import { authContext } from '#shared/auth-context';
import { guards } from '#shared/guards';
import { noContent } from '#shared/http';
import { HttpError } from '#shared/lib';
import { requireBrowserSession } from '#shared/mcp-request';
import { commonErrors, errors } from '#shared/responses';
import { mcpTool } from '#mcp/generate';
import { teamParams } from '#modules/teams/model';
import { workspaceParams } from '#modules/workspaces/model';
import { requireWorkspaceManager } from '#modules/workspaces/service';
import { requestProjectIds } from '#modules/agents/queue/service';
import {
  BudgetResponse,
  TeamBudgetsResponse,
  WorkspaceBudgetsResponse,
  budgetParams,
  createBudgetBody,
  monthQuery,
  updateBudgetBody,
} from './model';
import {
  budgetWorkspaceId,
  createBudget,
  deleteBudget,
  listBudgets,
  listTeamBudgets,
  monthOf,
  updateBudget,
  workspaceOfTeam,
  workspaceSummary,
} from './service';

// Monthly limits on what the internal agents of a workspace spend on models. Its owner and
// admins read and change them; a team's owners and managers read those that apply to the
// team. Only the reads are MCP tools, and a write with an API key or an OAuth token is
// refused with 403: an agent must not lift its own spending limit.
const BROWSER_ONLY = 'AI budgets are changed from a browser session';
export const aiBudgetRoutes = new Elysia({ name: 'ai-budgets', detail: { tags: ['AI Agents'] } })
  .use(authContext)
  .use(guards)
  .macro({
    // The owner or an admin of the workspace the budget belongs to. Anyone else gets the
    // 404 of an unknown budget.
    budgetManager(_enabled: boolean) {
      return {
        async resolve({ params, user }) {
          const budgetId = Number((params as { budgetId: string }).budgetId);
          const workspaceId = await budgetWorkspaceId(budgetId);
          if (workspaceId == null) throw new HttpError(404, 'Budget not found');
          try {
            return { standing: await requireWorkspaceManager(workspaceId, user) };
          } catch (err) {
            if (err instanceof HttpError && err.status === 404) {
              throw new HttpError(404, 'Budget not found');
            }
            throw err;
          }
        },
      };
    },
  })

  .get(
    '/workspaces/:workspaceId/ai-budgets',
    async ({ standing, query, request }) => {
      const month = monthOf(query.month);
      const projectIds = await requestProjectIds(
        { workspaceId: standing.workspaceId },
        request.headers,
      );
      const budgets = await listBudgets(standing.workspaceId, month, projectIds);
      return {
        month: month.month,
        ...(await workspaceSummary(standing.workspaceId, budgets, month, projectIds)),
        budgets,
      };
    },
    {
      workspaceManager: true,
      params: workspaceParams,
      query: monthQuery,
      response: { 200: WorkspaceBudgetsResponse, ...commonErrors },
      detail: {
        summary: 'Read the AI budgets of a workspace',
        description:
          'What the internal agents of every team of a workspace you manage (owner or admin) ' +
          'spent on models in the month, with the workspace limit, what is left, a linear ' +
          'forecast and the spend per day, and each budget with its spend. Work that a used-up ' +
          'budget applies to is refused. Over MCP the spend counts only the projects open to ' +
          'MCP, so `spent` and `usedUp` can be lower than the figures that refuse work, which ' +
          'count every project.',
        ...mcpTool('get_workspace_ai_budgets'),
      },
    },
  )

  .post(
    '/workspaces/:workspaceId/ai-budgets',
    async ({ standing, body, set, request }) => {
      requireBrowserSession(request, BROWSER_ONLY);
      set.status = 201;
      return createBudget(standing.workspaceId, body, standing.userId);
    },
    {
      workspaceManager: true,
      params: workspaceParams,
      body: createBudgetBody,
      response: { 201: BudgetResponse, ...commonErrors, ...errors(409) },
      detail: {
        summary: 'Add an AI budget',
        description:
          'A monthly limit for the whole workspace, one of its teams or one of its internal ' +
          'agents. One budget per target. Only from a browser session: an API key or an ' +
          'OAuth token is refused with 403.',
      },
    },
  )

  .patch(
    '/ai-budgets/:budgetId',
    async ({ params, body, request }) => {
      requireBrowserSession(request, BROWSER_ONLY);
      const budget = await updateBudget(params.budgetId, body);
      if (!budget) throw new HttpError(404, 'Budget not found');
      return budget;
    },
    {
      budgetManager: true,
      params: budgetParams,
      body: updateBudgetBody,
      response: { 200: BudgetResponse, ...commonErrors },
      detail: {
        summary: 'Change the limit of an AI budget',
        description:
          'Only from a browser session: an API key or an OAuth token is refused with 403.',
      },
    },
  )

  .delete(
    '/ai-budgets/:budgetId',
    async ({ params, request }) => {
      requireBrowserSession(request, BROWSER_ONLY);
      if (!(await deleteBudget(params.budgetId))) throw new HttpError(404, 'Budget not found');
      return noContent();
    },
    {
      budgetManager: true,
      params: budgetParams,
      response: { 204: t.Void(), ...commonErrors },
      detail: {
        summary: 'Remove an AI budget',
        description:
          'Only from a browser session: an API key or an OAuth token is refused with 403.',
      },
    },
  )

  .get(
    '/teams/:teamId/ai-budgets',
    async ({ membership, query, request }) => {
      const month = monthOf(query.month);
      const workspaceId = (await workspaceOfTeam(membership.teamId))!;
      const projectIds = await requestProjectIds({ workspaceId }, request.headers);
      return {
        month: month.month,
        budgets: await listTeamBudgets(membership.teamId, month, projectIds),
      };
    },
    {
      teamManager: true,
      params: teamParams,
      query: monthQuery,
      response: { 200: TeamBudgetsResponse, ...commonErrors },
      detail: {
        summary: 'List the AI budgets that apply to a team',
        description:
          "The workspace's budget, the team's and those of its agents, each with what it " +
          'spent in the month, for an owner or a manager of the team. Work that a used-up ' +
          'budget applies to is refused. Over MCP the spend counts only the projects open to ' +
          'MCP, so `spent` and `usedUp` can be lower than the figures that refuse work, which ' +
          'count every project.',
        ...mcpTool('list_team_ai_budgets'),
      },
    },
  );
