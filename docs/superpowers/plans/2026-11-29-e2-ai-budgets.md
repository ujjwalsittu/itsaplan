# Phase E2: AI budgets — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. One implementer at a time; `git add` by path.

**Goal:** Workspace owners and admins set monthly limits on what internal agents spend on models: one for the whole workspace, and optionally per team or per agent. Work that would start while a budget that applies to it is used up is refused with a clear reason. The settings page shows spent, limit, left and a forecast for the month, a daily spend chart, and the list of budgets. This replaces the "AI budgets" Pro preview.

**Architecture:** edition code only.
- **Table:** `agent_budget` in `apps/api/src/edition/db/schema.ts`, with a migration through `bun run db:generate:edition`. Columns: `id`, `workspace_id` (FK, cascade), `scope` (`workspace` | `team` | `agent`), `team_id` (nullable FK, cascade), `agent_id` (nullable FK, cascade), `monthly_limit_usd` (numeric), `created_by_user_id`, `created_at`, `updated_at`. A CHECK ties `scope` to the ids it needs. A unique index allows one budget per scope target.
- **Spend:** the model cost of internal-agent traces in the calendar month (UTC) for the scope, priced the same way `getAgentAnalytics` prices it (`ownPrices`, `estimateCost`). Reuse `tracedRuns` and the span reading in `modules/agents/core/runtime/analytics.ts`. Do not duplicate the pricing.
- **Enforcement:** `setRunRefusal` in `apps/api/src/edition/extensions.ts`. For `InternalWork { agentId, teamId, projectId }`, find the workspace, team and agent budgets that apply. If any has spent at or above its limit, return a reason naming it, for example "The AI budget of team Azeonics for November is used up (USD 50.00 of 50.00)". Spend per budget is cached in memory for 60 seconds, so a burst of runs can go slightly over the limit; the page says so. External agents are not covered, because they run on their own machines (the hook's contract).
- **Who may do what:**
  - Workspace owners and admins (`workspaceManager`) read and change budgets.
  - Team owners and managers may read the budgets that apply to their team, so they understand a refusal: workspace, their team, and their team's agents.
- **MCP:** the read routes are tools (`list_ai_budgets`, `get_ai_budget_spend`). Create, update and delete are not tools: an agent must not lift its own spending limit. This follows the same rule as `PATCH /teams/:teamId/mcp`.

**Spec:**
- Preview `apps/web/src/features/teams/components/workspace/preview/WorkspaceAgentBudgetsPreview.tsx`, with `WorkspacePreviewSpendChart.tsx` and `WorkspacePreviewBudgetList.tsx`.
- Copy `sections.previews.agentBudgets`.
- Hook `apps/api/src/modules/agents/core/run-refusal.ts`.

## Considered and rejected
- **Notifications at 80% and 100%:** rejected for now. The refusal reason is shown on the failed run and in chat, and the page shows the state. Add them only if a team asks.
- **Deferring work instead of refusing (`setRunAdmission`):** rejected. A budget that is used up stays used up until the month ends, so deferring would leave runs waiting for weeks.
- **Periods other than the calendar month:** rejected (YAGNI).

---

### Task E2.1: Table, spend and enforcement
- Schema and migration, applied with `db:migrate:edition` locally and on the test DB (see `docs/edition.md`).
- `apps/api/src/edition/ai-budgets/service.ts`:
  - `listBudgets(workspaceId)`, `createBudget`, `updateBudget`, `deleteBudget`.
  - `budgetSpend(budget, month)` and `dailySpend(scope, month)`.
  - `forecast`: linear from spend so far over the elapsed days of the month.
  - `refusalFor(work)` with the 60-second cache. Writes clear the cache entries they affect.
- `setRunRefusal(refusalFor)` in `edition/extensions.ts`. The api test preload resets it like the other edition setters.
- Tests:
  - Spend matches `getAgentAnalytics` cost for the same data.
  - A run, a chat answer and an API task are refused when the workspace, team or agent budget is used up, and allowed under it.
  - An external agent is unaffected.
  - Another workspace's budget never applies.
- Commit `feat(api): AI budgets and their spend`.

### Task E2.2: Routes
- Routes:
  - `GET /workspaces/:workspaceId/ai-budgets?month=YYYY-MM` returns the workspace summary (spent, limit, left, forecast, daily spend) and each budget with its spent figure.
  - `POST /workspaces/:workspaceId/ai-budgets`, `PATCH /ai-budgets/:id`, `DELETE /ai-budgets/:id`.
  - `GET /teams/:teamId/ai-budgets` returns the budgets that apply to the team, for its owners and managers.
- MCP tools on the two GETs only.
- Validation: the limit is above 0 and at most 1,000,000. The team and agent must belong to the workspace.
- Tests: access for each role, cross-workspace refusals, the write routes absent from the MCP tool list, and over MCP projects closed to MCP left out of the spend figures.
- Commit `feat(api): AI budget routes`.

### Task E2.3: Settings page
- `apps/web/src/edition/ai-budgets/WorkspaceAiBudgetsSection.tsx` follows the preview layout:
  - the four figures and the spend chart for the whole workspace;
  - a month picker (current and earlier months);
  - the budget list with spent and limit, a progress bar, and a "used up" state;
  - an add/edit dialog (scope, team or agent picker, monthly limit in USD) and a delete confirmation.
- Swap the `agent-budgets` entry in `edition/useWorkspaceSections.ts`.
- 14 locales in `edition/messages`.
- On the team's agent settings, a short notice lists the budgets that apply and their state. Find the team AI agents settings page and use `WorkspaceSectionExtras` or an existing slot. If no slot exists, skip it and say so.
- Web tests.
- Commit `feat(web): AI budgets page`.

### Task E2.4: Docs, gate, review
- Docs:
  - `docs/edition.md` features.
  - `docs/dev/agents.md`: the budgets section, explaining that runs are refused when a budget is used up, the 60-second cache, and that external agents are not covered.
  - `docs/mcp.md` appendix: the 2 read tools, and the writes listed as not available over MCP.
- Full gate, whole-branch review, security audit, fix wave.
