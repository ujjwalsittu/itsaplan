# Phase 2.5: Consolidate phases 1-2 with the built-in features — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove what phases 1-2 duplicated from It's a Plan Community, route our features through the built-in mechanisms (forecast, health, inbox filters, notification outbox and preferences, revision scopes, views, dashboards, copy, export, search, agent framing), and keep every capability our Plane data and agents rely on.

**Architecture:** No new concepts. Each task replaces a parallel solution with the upstream one or plugs our feature into an upstream registry. Phase 1-2 code stays in the core files it already lives in (moving it into the edition would need new migrations on staging for no user gain); new work after this plan goes into our edition (see the roadmap plan).

**Tech Stack:** Bun, Elysia, Drizzle/Postgres, Next.js, react-query, next-intl.

**Spec:** Duplication audit `…/side-session-notes/local_c3349f47-61ea-44f5-82e8-f0f00f280b89/itsaplan-duplication-audit.md` (verdicts and file:line). Phase 1 and 2 plans in this folder.

## Global Constraints

- Same as phases 1-2: AGENTS.md rules, Bun only, migrations through `db:generate`, tests per route, 14 locales, no attribution, hook emulation (pre-commit hook inactive on this machine), one implementer at a time.
- Behaviour our users see must not regress: milestones, modules, epics, decisions, waiting-on, the Brief, project updates, Slack DMs and buttons keep working and keep their MCP tool names.
- Each removal deletes code and its tests, and the replacement has tests.

## Rulings

- **Milestones stay a table** (not merged into initiatives): 192 Plane items, Plane MCP agents, and an issue may need both an initiative and a milestone. Initiatives stay "goal with owner and status"; milestones are "dated checkpoint". Milestone health reuses `computeHealth` (start = milestone `created_at`).
- **Modules and epics stay.** Epic stays a flag on issue types.
- **Predicted finish uses upstream `forecastCompletion`** over the burn-up series, so the Brief, Updates page and dashboard Burnup widget show the same date. The `Health` type comes from `initiatives/health.ts`.
- **Priority inbox becomes a client preset** of the existing `types` / `includeRead` / `includeSnoozed` filters; the server `priority` parameter is removed; the upstream Display menu comes back.
- **Slack daily brief and milestone alerts go through the `notification_delivery` outbox** and the worker's `sendSlack`; `decision` and a new `digest` event join the notification preference matrix (Slack on by default for both, email on by default for decisions). `slack-client.ts` and the digest's own release/pause logic are deleted.
- `shared/progress.ts` stays (making upstream use it would edit upstream files); a comment names the two upstream copies.

---

### Task 1: Health and forecast reuse
- Replace `predictFinish` with a call into `analytics/service.ts` `forecastCompletion` (extract a batched helper that builds the per-project day series for many projects in a constant number of queries if `getBurnup` is per project). `projectHealth` keeps its rule (latest update wins; else at_risk when the projected date passes the target) but the fallback uses `computeHealth` with the target milestone when a start date exists. Import `Health` from initiatives; delete the duplicate type.
- Milestone DTO gains `health` from `computeHealth` (keep `status` upcoming/overdue/completed).
- Tests: unit tests on the adapter; integration tests updated so the Brief, `/projects/:key/health` and the Burnup endpoint agree on one projected date for the same data.

### Task 2: Inbox preset
- Remove `priority` from `GET /notifications` (model, service, MCP schema text). Web "Needs action" = preset `{ types: ['mentioned','assigned','decision'], includeRead: false, includeSnoozed: false }`; restore the upstream show-read / show-snoozed Display menu; keep `withPriority` behaviour as a preset switch (drop non-action types). Shrink the `InboxToolbar.tsx` diff toward upstream.
- MCP: `list_notifications` description says how to ask for action items with `types`.
- Tests: web unit for the preset; api tests for the removed param deleted.

### Task 3: Slack DMs through the outbox, preferences for decision and digest
- `EventKey` gains `decision` and `digest`; defaults: decision → in-app, Slack, email on; digest → Slack on. Preferences UI rows in all locales.
- `notification_delivery.project_id` becomes nullable with `workspace_id` nullable and a CHECK that one is set; the worker resolves the Slack app from the workspace (or instance) when there is no project. (Smallest schema change; migration.)
- The digest loop keeps the per-day claim in `brief_visit` but inserts delivery rows (payload with `blocks`) instead of posting; it skips users whose `digest` preference is off. Remove `slack-client.ts`, release/pause code, and their tests; worker tests cover the new no-project delivery.
- Decision notifications honour the matrix for every channel.

### Task 4: Blocked and waiting on the board
- Extract the "open blocker" predicate from `issues/service.ts` (~618) into a shared function used by both `GET /issues?blocked=true` and `blocked.ts`.
- Add a `waiting` work-item filter (issue has an open waiting row) server-side and in `utils/filterFields.ts`; board card shows a small "waiting on X" marker beside the blocked tint.

### Task 5: Views, analytics, dashboards
- `milestone` and `module` as group-by fields and display properties (`apps/web/src/utils/viewSettings.ts`, `references.ts` group keys, board lanes).
- Burn-up and breakdown accept `milestoneId` / `moduleId` (like `initiativeId`).
- Dashboard widgets: "Project health" (health + projected finish + latest update) and "Milestone progress" in `widgetCatalog.ts`.

### Task 6: Project lifecycle: toggles, copy, templates, export, search
- `PROJECT_FEATURES` gains `milestones` and `modules` (columns `milestones_enabled`, `modules_enabled`, default true); settings toggles, sidebar gates, `feature:` on routes. (This reverses the phase-1 "always on" ruling now that we integrate with upstream toggles.)
- Project copy and templates carry milestones and modules (definitions, not issue links); export includes milestones, modules, issue milestone/module refs, decisions and waiting rows.
- Search: `GET /projects/:key/milestones?search=` and modules, plus command-palette groups like `CommandPaletteInitiatives`.

### Task 7: Project updates complete
- Revision trigger on `project_update` (bump `board` scope) so the Updates page and Brief refresh live.
- Edit (author or project admin) and delete (author or admin) routes + MCP tools `update_project_update`, `delete_project_update`; notify project members with a new notification type `project_update` (in the preference matrix, in-app default on).

### Task 8: Agents and MCP wording
- MCP catalog aliases: `milestone: ['milestone','initiative']`, `epic: ['epic','initiative']`.
- Agent framing (`agents/core/prompt/framing.ts` ~89, ~107): tell agents to use `ask_decision` for a human decision and `set_issue_waiting` when blocked on a person, instead of a "question comment".
- `docs/dev/access-model.md`: milestones/modules use the `cycles` resource; updates use `work_items` edit.

### Task 9: Translations
- Translate the English copy left in non-English locale files for phases 1-2 namespaces (milestones, modules, epics, supervision, brief, projectUpdates, inbox keys). Machine-quality is acceptable; keep keys identical; lint passes.

### Task 10: Gate and docs
- Update docs/supervision.md, importing-from-plane.md where behaviour changed. Full gate; whole-branch review; security audit; fix wave.
