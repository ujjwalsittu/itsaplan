# Phase E1: Workspace dashboard and extra agent analytics — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. One implementer at a time; `git add` by path.

**Goal:** Replace the two Pro previews with working features of our edition: the workspace dashboard (activity across the teams and projects of a workspace) and the extra panels under the team and workspace agent dashboards (by person, by trigger, by schedule, tools, run time).

**Architecture:** Edition code only.

- web: `apps/web/src/edition/useWorkspaceSections.ts` swaps the `dashboard` entry's `Component`. `apps/web/src/edition/index.ts` exports our `AgentAnalyticsExtras`.
- api: routes in `apps/api/src/edition/routes.ts`, a module under `apps/api/src/edition/workspace-dashboard/` and `apps/api/src/edition/agent-analytics/`.
- No new tables: every figure is computed from existing tables (`team`, `project`, `project_member`, `issue`, `issue_worklog`, `agent_schedule`, `agent_run`, traces and spans read by `modules/agents/core/runtime/analytics.ts`, attachments for storage).
- Every new route is an MCP tool and respects the MCP rules (project and team MCP switches, bound project) through the existing helpers in `apps/api/src/shared/access.ts`.

**Spec:**
- Preview shapes:
  - `apps/web/src/features/teams/components/workspace/preview/WorkspaceDashboardPreview.tsx`
  - `apps/web/src/features/agent-analytics/components/AgentAnalyticsPreview.tsx`
  - copy in `apps/web/messages/en/*.json` under `sections.previews.dashboard` and the analytics preview keys.
- Hook contracts: the extension-point map in the shared notes folder (`useWorkspaceSections`, `AgentAnalyticsExtras`).

## Rules

- Read `docs/edition.md` first. New code goes in `edition/` folders; no upstream file is edited.
- Reuse the existing analytics code: `workspaceScope`, `tracedRuns`, `modelsCalled`, `getAgentAnalytics` in `runtime/analytics.ts`, the panel components in `features/agent-analytics/components` (`Panel`, `BarList`, `StatCards`, `PanelEmpty`), and the workspace preview layout.
- Who may see what:
  - The dashboard is for workspace owners and admins, the same people the preview section is shown to. Check how `useWorkspaceSections` gates `dashboard`, and enforce the same rule on the api.
  - Counts cover only teams and projects of that workspace.
  - Over MCP, projects closed to MCP are left out (`mcpOpenProjectIds`).
- Agent analytics extras use the same permission and scope rules as the existing team and workspace agent-analytics routes (`modules/agents/core/index.ts` ~441 and ~473). Read them and apply the same guard.
- Messages: English in `apps/web/src/edition/messages/en.json` through `cloudMessages`; the other 13 locales in `edition/messages/*.json` (machine translation is fine).
- Tests: api integration tests for every route, including the refusals (non-admin, other workspace, MCP closed). Web unit tests for the swapped section and the extras.

---

### Task E1.1: Workspace dashboard api
- `GET /workspaces/:workspaceId/dashboard?days=30` (MCP tool `get_workspace_dashboard`). It returns:
  - **summary:** teams, projects (not archived), people (distinct human members, agents excluded), AI agents, open issues (not completed, canceled or archived), storage bytes (sum of attachment sizes in the workspace; find the existing storage-usage helper first).
  - **agents:** runs per day for the window, plus the top 3 agents by runs (reuse `workspaceScope`).
  - **schedules:** the next 5 scheduled agent runs (agent, project, next run time).
  - **time:** minutes logged per day from `issue_worklog`, and the top 3 people by minutes.
  - **flow:** issues created and completed in the window, current open issues by state type.
  - **projects:** the 5 most active projects (issue activity in the window), each with open issues and health (reuse `projectHealth` from supervision).
  - **teams:** the 5 most active teams, each with projects, members and open issues.
- Queries are bounded: a constant number per request, no per-project loop.
- Commit `feat(api): workspace dashboard data`.

### Task E1.2: Workspace dashboard page
- `apps/web/src/edition/workspace-dashboard/WorkspaceDashboardSection.tsx` follows the preview layout (summary tiles, six blocks) with real data, a 7/30/90-day switch, and empty states.
- `edition/useWorkspaceSections.ts` replaces the `dashboard` entry's `Component`, as E0 did for `scim`.
- Live refresh through `useLiveRefresh` on `inbox:all` is not needed; refetch on focus is enough.
- Commit `feat(web): workspace dashboard`.

### Task E1.3: Extra agent analytics api
- `GET /teams/:teamId/agent-analytics/extras?days=` and `GET /workspaces/:workspaceId/agent-analytics/extras?days=` (MCP tools `get_team_agent_analytics_extras`, `get_workspace_agent_analytics_extras`). Each returns:
  - **byPerson:** runs, tokens and cost per initiating person (the person who started the run, or whose mention or assignment did).
  - **byTrigger:** runs and cost per trigger (mention, assignment, schedule, chat, API, delegation; use the stored trigger field).
  - **bySchedule:** runs, failures and cost per schedule.
  - **tools:** calls and failures per tool, from spans.
  - **runTime:** median and p95 run duration per day.
- "By workflow" is left out until E7 builds workflows; the panel does not render.
- Same guard and scope as the existing agent-analytics routes; trace retention limits apply as they do there.
- Commit `feat(api): extra agent analytics`.

### Task E1.4: Extra agent analytics panels
- `apps/web/src/edition/AgentAnalyticsExtras.tsx` renders the five panels with the existing `Panel` and `BarList` components, plus a small run-time line chart in the style of `TokensOverTime`.
- It is exported from `edition/index.ts` and appears on the team and workspace agent dashboards.
- Commit `feat(web): extra agent analytics panels`.

### Task E1.5: Docs, gate, review
- `docs/edition.md` lists the two features. User doc: a short section in `docs/` (find where agent analytics is documented and add to it; add the dashboard to the workspace settings doc).
- Full gate, whole-branch review, security audit, fix wave.
