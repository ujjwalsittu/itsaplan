# Phase 1: Work-model parity with Plane — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give our It's a Plan fork milestones, modules, epics and Plane's start-before / finish-before dependencies, and extend the Plane importer so a Plane project (ours: PLAT, OSMG, GRC, AxionIQ) moves over with all of them, plus types, custom fields, pages, work logs and inline images.

**Architecture:** Each concept is a new api module under `apps/api/src/modules/` (index/model/service), a Drizzle table in `packages/db/src/schema/app.ts`, and a web feature under `apps/web/src/features/`. Milestones copy the shape of the issue → initiative link (one nullable FK on `issue`); modules copy the label join (`issue_module`); epics are a flag on `issue_type`; dependencies are two new `issue_link` kinds. MCP tools come for free from `mcpTool(...)` in each route's `detail`. The importer gets new `SourceReader` methods and Plane adapter reads; the worker phases stay.

**Tech Stack:** Bun, Elysia + TypeBox, Drizzle + Postgres, Next.js App Router, react-query, next-intl, shadcn/ui.

**Spec:** `docs/migration/from-plane-assessment.md` (what we use in Plane and what is missing). Plane reference code (read only): `/Users/ujjwalsittu/development/plane/apps/api/plane/db/models/{milestone,module,issue_type}.py`, `.../api/views/{milestone,module,work_item_relation,work_log,page,issue_property,inline_asset}.py`.

## Global Constraints

- Read and follow `AGENTS.md`, `apps/api/AGENTS.md`, `apps/web/AGENTS.md`, `apps/worker/AGENTS.md`, `packages/db/AGENTS.md` before touching each area. They override this plan where they conflict.
- Bun only. Run commands from the repo root unless a step says otherwise.
- One api test file: `cd apps/api && bun test --env-file=../../.env.test <path>`. Worker and `packages/db` need the same flag. api, worker, bot and db suites share one test DB: never run two of them at once.
- Schema change → `bun run db:generate` → `bun run db:migrate` → `bun run db:migrate:test`. Never `drizzle-kit push`. Commit the generated SQL and `meta/` files.
- Keep changes additive so the fork rebases onto upstream: new files over edits; where an existing file must change, add lines next to the cycle/initiative equivalents rather than restructuring.
- Access: milestones and modules are planning objects and use the existing `cycles` permission resource (`permission: ['cycles', <action>]`), so no change to the permission matrix or to stored roles. Pickers on an issue read under `['work_items','read']`, the same as `/cycles/options`. No new project feature toggle: both are always on.
- Every route has `detail.summary`, a `response` map from `shared/responses.ts`, and (for the tools listed in each task) `...mcpTool('<name>')`. Register each new feature with `.use()` in `apps/api/src/planner.ts` and its tag in `app.ts`'s swagger `documentation.tags`.
- Web strings: add keys to `apps/web/messages/en/<ns>.json` and the same keys (English text is allowed) to all 13 other locales, or `bun run lint` fails. New namespaces also go in `coreMessages` (`apps/web/src/i18n/messages.ts`). Logical CSS utilities only (`ms`/`me`, `ps`/`pe`, `text-start`).
- Commits: `type(scope): summary`, scope = one app/package or none. Never add Co-Authored-By or any Claude/Anthropic attribution. Never `--no-verify`. Do not push.
- Each task ends green on: its own tests, `bun run typecheck`, `bun run lint` (lint may be slow; run it at least once per task).

## Review Focus

- Deleting a milestone or module leaves its issues alone (FK `set null` / join `cascade`), and an issue page that showed it still loads. Test in Tasks 2 and 3.
- An issue may not take a milestone or module of another project (400), including through bulk update and MCP. Test in Tasks 2 and 3.
- Progress counts ignore archived unfinished issues, as cycles do, and a milestone with no issues reports `{ total: 0 }`, not a missing row. Test in Task 2.
- A dependency relation and its inverse are the same row: "A start_before B" then "B start_after A" answers 409, not a second row. Test in Task 5.
- A Plane import run twice against the same project reuses milestones and modules by name instead of duplicating them; a Plane instance without the fork's milestone endpoint (upstream Plane answers 404) still imports everything else. Test in Task 9.

---

## File structure

| Area | New | Changed |
| --- | --- | --- |
| db | — | `packages/db/src/schema/app.ts` (tables `milestone`, `project_module`, `issue_module`; columns `issue.milestone_id`, `issue_type.is_epic`; `issue_link` kind check), new migration in `packages/db/drizzle/` |
| api milestones | `apps/api/src/modules/milestones/{index,model,service}.ts`, `__tests__/integration/milestones.test.ts` | `planner.ts`, `app.ts` |
| api modules | `apps/api/src/modules/modules/{index,model,service}.ts`, `__tests__/integration/modules.test.ts` | `planner.ts`, `app.ts` |
| api issues | — | `issues/{model,service,index,activity,webhook-payload,links}.ts`, `agents/core/issue-query.ts`, `mcp/catalog.ts` |
| api epics | `apps/api/src/modules/issues/epics.ts`, test `issues/__tests__/integration/epics.test.ts` | `issue-types/{model,service}.ts`, `issues/index.ts` |
| web | `features/milestones/`, `features/modules/`, `features/epics/`, `lib/api/endpoints/{milestones,modules}.ts`, `services/{milestones,modules}.service.ts`, routes under `app/[teamRef]/(shell)/[projectKey]/{milestones,modules,epics}/`, messages `milestones.json`, `modules.json` | `features/issue/components/{detail/IssueProperties.tsx,create/NewIssueModal.tsx}`, `features/issue/components/fields/` (new selects), `components/layout/SidebarWorkNav.tsx`, `utils/{issueLinks,paths,filterFields,filters}.ts`, `lib/api/endpoints/{issues,issueTypes}.ts`, issue-type settings |
| worker | — | `canonical.ts`, `reader.ts`, `plane-adapter.ts`, `import-store.ts`, `import-worker.ts`, tests |
| docs | — | `docs/importing-from-plane.md`, `docs/dev/plane-import.md`, `docs/dev/plane-import-source-notes.md` |

---

### Task 1: Schema and migration

**Files:**
- Modify: `packages/db/src/schema/app.ts`
- Create: generated `packages/db/drizzle/02xx_work_model_parity.sql` (+ `meta/`)

**Interfaces — Produces** (exported from `@repo/db`):
- `milestone` table `milestone`: `id serial pk`, `project_id int not null → project.id cascade`, `title text not null`, `description text not null default ''`, `target_date date null`, `position double precision not null default 0` (sparse, `MAX+1000`), `created_at`, `updated_at` timestamptz default now. Index `milestone_project_idx (project_id, position)`.
- `projectModule` table `project_module`: `id`, `project_id → project cascade`, `name text not null`, `description text not null default ''`, `status text not null default 'planned'` with CHECK `status IN ('backlog','planned','in_progress','paused','completed','canceled')`, `lead_user_id text null → user.id set null`, `start_date date null`, `target_date date null`, `position double precision not null default 0`, `created_at`, `updated_at`. `unique (project_id, name)`. CHECK `target_date >= start_date` when both set.
- `issueModule` table `issue_module`: `issue_id → issue cascade`, `module_id → project_module cascade`, `created_at`; pk `(issue_id, module_id)`; index on `module_id`.
- `issue.milestoneId` → column `milestone_id int null → milestone.id set null`, partial index `issue_milestone_idx` where not null (copy `issue_initiative_idx`).
- `issueType.isEpic` → `is_epic boolean not null default false`.
- `issue_link_kind_check` becomes `kind IN ('blocks','relates','duplicates','start_before','finish_before')`.

Each new table gets a one-paragraph comment in the style of its neighbours (what it is, how issues reach it, what a delete does).

- [ ] **Step 1:** Add the tables and columns above next to `cycle` / `initiative` / `issueLabel`.
- [ ] **Step 2:** `bun run db:generate`. Open the SQL; append `CREATE TRIGGER issue_module_rev AFTER INSERT OR UPDATE OR DELETE ON issue_module FOR EACH ROW EXECUTE FUNCTION rev_issue_child('issue_id', 'board');` so the board and the issue page refresh when an issue joins or leaves a module.
- [ ] **Step 3:** `bun run db:migrate && bun run db:migrate:test`. Expected: applies without error.
- [ ] **Step 4:** `bun run typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(db): add milestones, modules, epic types and dependency kinds`.

### Task 2: Milestones api + issue field

**Files:**
- Create: `apps/api/src/modules/milestones/{index,model,service}.ts`, `apps/api/src/modules/milestones/__tests__/integration/milestones.test.ts`
- Modify: `apps/api/src/planner.ts`, `apps/api/src/app.ts` (tag `Milestones`), `apps/api/src/modules/issues/{model,service,index,activity,webhook-payload}.ts`, `apps/api/src/modules/agents/core/issue-query.ts`, `apps/api/src/mcp/catalog.ts`

Reference shape: `modules/cycles` for the progress aggregate and cross-project list, `modules/initiatives` for `initiativeId` on the issue (assert same project, activity entry, filter, DTO, bulk patch).

**Interfaces — Produces:**
- `MilestoneRow { id: number; projectId: number; title: string; description: string; targetDate: string | null; position: number; status: 'upcoming' | 'overdue' | 'completed'; createdAt: string; updatedAt: string; progress: { completed: number; canceled: number; total: number } }`. `status` is derived: `completed` when `total > 0` and every counted issue is completed or canceled; else `overdue` when `targetDate < today (UTC)`; else `upcoming`.
- service: `listMilestones(projectId)`, `listMilestonesInProjects(projectIds)` (adds `projectRef, projectKey, projectName, teamName`), `getMilestone(id)`, `getMilestoneProjectId(id)`, `createMilestone(projectId, body)`, `updateMilestone(id, patch)`, `deleteMilestone(id)`, `getMilestoneRef(id): Promise<{ id; projectId; title } | null>`.
- Routes and MCP tools:
  - `GET /projects/:projectKey/milestones` → `list_milestones` (ordered by `position`, then `target_date`, then `id`)
  - `GET /projects/:projectKey/milestones/options` → `[{ id, title, targetDate }]`, `['work_items','read']`, no MCP tool
  - `POST /projects/:projectKey/milestones` → `create_milestone` body `{ title (minLength 1), description?, targetDate?: isoDate | null }`
  - `GET /milestones` → `list_milestones_all_projects` (copy `GET /cycles`, `requiresPermission(['cycles','read'])`)
  - `GET|PATCH|DELETE /milestones/:milestoneId` → `get_milestone`, `update_milestone` (patch also takes `position`), `delete_milestone` (`destructiveHint`)
- Issue: `milestoneId: number | null` on the issue DTO, board issue, create body, update body, bulk patch, list filter (`milestoneId` query, `null`/`none` meaning "no milestone" exactly as `initiativeId` does), agent issue query, webhook payload; activity field `milestone` recorded on change with `{ from, to }` sides from `getMilestoneRef`.
- `mcp/catalog.ts`: add `'milestone'` to the noun list beside `'cycle'`; synonym `milestone: ['milestone']`, `checkpoint: ['milestone']`.

- [ ] **Step 1: Failing tests** in `milestones.test.ts` (`beforeEach(resetDb)`, build state through the API):
  - `creates, lists in position order, gets, updates and deletes a milestone` — create two, expect list `[first, second]`, `progress: { total: 0, completed: 0, canceled: 0 }`, `status: 'upcoming'`; patch `title`, `targetDate`; delete → 204, get → 404.
  - `rejects an empty title (400) and an invalid targetDate (400)`.
  - `an issue takes a milestone of its project and shows it` — create issue with `milestoneId`, read issue → `milestoneId`; list issues `?milestoneId=<id>` returns it, `?milestoneId=none` does not.
  - `refuses a milestone of another project (400)` on create, update and bulk update.
  - `progress counts completed issues and leaves out archived unfinished ones` — 3 issues, one moved to a completed column, one archived in an unstarted column → `{ total: 2, completed: 1 }`; complete the other → `status: 'completed'`.
  - `status is overdue when targetDate is past and work remains`.
  - `deleting a milestone keeps its issues` — issue reads `milestoneId: null` afterwards.
  - `records a milestone change in the issue activity`.
  - `a non-member gets 403; GET /milestones lists only readable projects`.
- [ ] **Step 2:** Run `cd apps/api && bun test --env-file=../../.env.test src/modules/milestones`. Expected: FAIL (routes missing).
- [ ] **Step 3:** Implement the module and the issue wiring listed above.
- [ ] **Step 4:** Run the milestones tests, then the issues suite (`src/modules/issues`) and the MCP tests (`src/mcp`). Expected: PASS. If an MCP snapshot test lists tools, update it to include the new tools.
- [ ] **Step 5:** Commit `feat(api): add milestones`.

### Task 3: Modules api + issue membership

**Files:**
- Create: `apps/api/src/modules/modules/{index,model,service}.ts`, `apps/api/src/modules/modules/__tests__/integration/modules.test.ts`
- Modify: `planner.ts`, `app.ts` (tag `Modules`), `issues/{model,service,index,activity,webhook-payload}.ts`, `agents/core/issue-query.ts`, `mcp/catalog.ts`

**Interfaces — Consumes:** `projectModule`, `issueModule` from Task 1. **Produces:**
- `ModuleRow { id; projectId; name; description; status: ModuleStatus; leadUserId: string | null; startDate: string | null; targetDate: string | null; position: number; createdAt; updatedAt; progress: { completed; canceled; total } }`, `type ModuleStatus = 'backlog' | 'planned' | 'in_progress' | 'paused' | 'completed' | 'canceled'`.
- Routes / MCP tools: `GET /projects/:projectKey/modules` (`list_modules`), `GET /projects/:projectKey/modules/options` (`[{ id, name, status }]`, work_items read), `POST /projects/:projectKey/modules` (`create_module`, duplicate name → 409 via `rethrowDuplicate`), `GET /modules` (`list_modules_all_projects`), `GET|PATCH|DELETE /modules/:moduleId` (`get_module`, `update_module`, `delete_module` destructive), `POST /modules/:moduleId/issues` body `{ issueIds: number[] (minItems 1) }` → `{ added: number }` (`add_issues_to_module`; issues of another project → 400; already-member ignored), `DELETE /modules/:moduleId/issues/:issueId` → 204 (`remove_issue_from_module`).
- `leadUserId` must be a project member (reuse the assignee check `issues/service.ts` uses); else 400.
- Issue: `moduleIds: number[]` on the issue DTO and board issue (sorted ascending); `moduleIds?: number[]` on create and update bodies replaces the set (same project check); list filter `moduleId` (issues in that module; `none` = in no module). Activity field `modules` with added/removed names, recorded by the add/remove routes and by an update that changes the set.

- [ ] **Step 1: Failing tests** in `modules.test.ts`:
  - `CRUD with status, lead and dates; duplicate name → 409; bad status → 400; targetDate before startDate → 400; lead who is not a member → 400`.
  - `adds and removes issues; an issue can be in two modules; issue DTO lists moduleIds`.
  - `refuses an issue of another project (400)`, and `moduleIds` of another project on issue update (400).
  - `progress counts like milestones` (completed / archived rule).
  - `?moduleId=<id>` and `?moduleId=none` filters.
  - `deleting a module keeps its issues and empties their moduleIds`.
  - `non-member 403`.
- [ ] **Step 2:** Run `cd apps/api && bun test --env-file=../../.env.test src/modules/modules`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run modules, issues and mcp tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat(api): add modules`.

### Task 4: Epics api

**Files:**
- Create: `apps/api/src/modules/issues/epics.ts`, `apps/api/src/modules/issues/__tests__/integration/epics.test.ts`
- Modify: `apps/api/src/modules/issue-types/{model,service}.ts`, `apps/api/src/modules/issues/{index,model}.ts`, project payload that lists issue types (`get_project`) so it carries `isEpic`

**Interfaces — Produces:**
- `IssueTypeResponse.isEpic: boolean`; `createIssueTypeBody.isEpic?: boolean`; `updateIssueTypeBody.isEpic?: boolean`.
- `EpicRow { id; sequenceNumber; identifier; title; columnId; typeId; assigneeUserId; startDate; dueDate; milestoneId; archived: boolean; progress: { completed; canceled; total } }` where progress counts the epic's direct subtasks by column state type (archived unfinished left out, same rule as Task 2).
- `GET /projects/:projectKey/epics` (`['work_items','read']`, MCP `list_epics`): the project's non-archived issues whose type has `is_epic`, ordered by `position`. `listEpics(projectId): Promise<EpicRow[]>` in `epics.ts`.

- [ ] **Step 1: Failing tests:** `an issue type can be marked as an epic and read back`; `list_epics returns epic issues with child progress` (epic with 3 subtasks, 1 completed → `{ total: 3, completed: 1 }`); `a plain issue is not listed`; `archived epic is not listed`.
- [ ] **Step 2:** Run `cd apps/api && bun test --env-file=../../.env.test src/modules/issues/__tests__/integration/epics.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run epics, issue-types and issues tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat(api): mark issue types as epics and list epics`.

### Task 5: Dependency relations

**Files:**
- Modify: `apps/api/src/modules/issues/{links,model}.ts`, links test file under `issues/__tests__/integration/`
- Modify: `apps/web/src/utils/issueLinks.ts`, `apps/web/src/lib/api/endpoints/issues.ts`, `apps/web/messages/*/issueLinks.json`

**Interfaces — Produces:**
- `IssueLinkKind = 'blocks' | 'relates' | 'duplicates' | 'start_before' | 'finish_before'`.
- `IssueLinkInputKind` adds `'start_before' | 'start_after' | 'finish_before' | 'finish_after'`. `start_after` is the row `start_before` with the issues swapped; `finish_after` likewise. `INVERSE_KIND` and `storedLink` extended. Plane meaning: "A start_before B" = A must start before B starts; "A finish_before B" = A must finish before B finishes.
- `StoredLinkKind` / `issueLinkKind` TypeBox unions and their MCP descriptions list the new values.
- Web: icons (`lucide-react` `ArrowRightToLine` for start, `Flag` for finish — any calm pair is fine), `LINK_RELATIONS` order `blocked_by, blocks, start_before, start_after, finish_before, finish_after, duplicates, duplicated_by, relates`; `linkRelation` / `inverseRelation` handle the new kinds; `issueLinks.relations.*` and `issueLinks.phrases.*` keys for all four. `CREATE_LINK_RELATIONS` gains the four. `isBlocked` is unchanged (dependencies do not tint the board).

- [ ] **Step 1: Failing tests:** `creates start_before and reads start_after from the other issue`; `finish_after stores as finish_before swapped`; `a dependency and its inverse are one relation (409)`; `a pair can be blocks and start_before at once` (different kinds).
- [ ] **Step 2:** Run the links test. Expected: FAIL.
- [ ] **Step 3:** Implement api, then web.
- [ ] **Step 4:** Run links tests, `bun run typecheck`, `bun run lint`. Expected: PASS.
- [ ] **Step 5:** Commit `feat: add start-before and finish-before dependencies`.

### Task 6: Milestones UI

**Files:**
- Create: `apps/web/src/lib/api/endpoints/milestones.ts`, `apps/web/src/services/milestones.service.ts`, `apps/web/src/features/milestones/{MilestonesPage,MilestoneDetailPage}.tsx` and `components/` (list row with progress bar and target date, form dialog, delete dialog, detail header), `apps/web/src/app/[teamRef]/(shell)/[projectKey]/milestones/page.tsx` and `milestones/[milestone]/page.tsx`, `apps/web/src/features/issue/components/fields/MilestoneSelect.tsx`, `apps/web/messages/*/milestones.json`
- Modify: `SidebarWorkNav.tsx` (entry after Cycles, shown when `can('cycles','read')`), `ShellHeaderTitle.tsx`, `utils/paths.ts` (`milestonesPath`, `milestonePath`), `IssueProperties.tsx` and `NewIssueModal.tsx` (MilestoneSelect beside CycleSelect), `BulkActionBar.tsx` (set milestone), `utils/filterFields.ts` + `utils/filters.ts` (milestone filter), `lib/api/endpoints/issues.ts` (`milestoneId`), `utils/revScopes`-driven refresh as the cycles pages do, `i18n/messages.ts`.

Copy the structure of `features/cycles` and `features/initiatives` (one component per file, ≤ ~120 lines). The detail page shows the milestone's title, description, target date, progress and its issues through the same board/list component `CycleIssuesBoard` uses, filtered by `milestoneId`. Users with `cycles` create/edit/delete see the actions; readers see values only. Toast on success. Live refresh with the `board` scope.

- [ ] **Step 1:** Unit test (bun test, colocated like `documentTree.test.ts`) for a pure `milestoneStatusTone(status)` / progress-percent helper in `features/milestones/utils/`, failing first.
- [ ] **Step 2:** Implement endpoints, service hooks, pages, select, nav, filter, bulk action, messages in all 14 locales.
- [ ] **Step 3:** `bun run typecheck && bun run lint` and the web unit tests (`cd apps/web && bun test`). Expected: PASS.
- [ ] **Step 4:** Run the app (`bun run dev`), sign up a local test user, create a milestone, give an issue a milestone, open the detail page; take a screenshot through the built-in browser. Expected: progress updates when the issue is completed.
- [ ] **Step 5:** Commit `feat(web): add milestones`.

### Task 7: Modules UI

Same as Task 6 with `modules`: endpoints, service, `features/modules` list (status chip, lead avatar, dates, progress) and detail page (issues filtered by `moduleId`, add existing issues through the issue search picker the relations panel uses, remove from module), `ModuleSelect.tsx` (multi-select, writes `moduleIds`) in `IssueProperties` and `NewIssueModal`, sidebar entry after Milestones, module filter, messages `modules.json` in all locales. Unit test for the status → label/tone helper first. Commit `feat(web): add modules`.

### Task 8: Epics UI

**Files:** issue type settings (find the component that edits `isDefault` in `features/settings`), `apps/web/src/features/epics/EpicsPage.tsx` + `components/`, route `app/[teamRef]/(shell)/[projectKey]/epics/page.tsx`, sidebar entry (shown when the project has an epic type), `lib/api/endpoints/issueTypes.ts` (`isEpic`), `lib/api/endpoints/issues.ts` (`listEpics`), messages (reuse the `issue` namespace or add `epics` keys to `workItems.json`).

- Issue type settings: an "Epic" switch per type (`isEpic`), readers see On/Off status.
- Epics page: one row per epic with identifier, title, state, assignee, dates, milestone and a progress bar from `progress`; a row opens the issue. The issue page of an epic already lists its subtasks; add an "Epic" badge next to the type when `isEpic`.
- Unit test for the progress percent helper first (reuse Task 6's helper if it is generic — then move it to `apps/web/src/utils/progress.ts`, which already exists, instead of duplicating).
- Commit `feat(web): add an epics page`.

---

## Importer tasks

The Plane wire shapes these tasks rely on are in the survey note
`docs/dev/plane-import-source-notes.md` (Task 12 adds a "Fork endpoints" section from it). Summary:
paths are under `/api/v1/workspaces/<slug>/projects/<pid>/`; PAGINATED lists use `per_page`,
`cursor`, `next_page_results`, `results`; BARE answers are plain arrays.

| Data | Plane endpoint | Shape notes |
| --- | --- | --- |
| milestones | `milestones` PAGINATED (fork only; upstream answers 404) | `id, title, description, target_date, sort_order`; issues carry `milestone_id` |
| modules | `modules/` and `archived-modules/` PAGINATED; `modules/<id>/module-issues/` PAGINATED full work items | `status` uses `in-progress` and `cancelled`; `lead` is a user uuid |
| types | `work-item-types` BARE (fork only) | `id, name, is_epic, is_default`; issues carry `type_id` |
| custom fields | `work-item-properties` BARE; `work-item-properties/<pid>/options`; `work-items/<wid>/work-item-properties/<pid>/values` (404 = no value; list when `is_multi`) | `property_type` `TEXT|DATETIME|DECIMAL|BOOLEAN|OPTION|RELATION|URL|EMAIL|FILE`, `relation_type` `ISSUE|USER` |
| work logs | `work-items/<wid>/worklogs` BARE (fork only) | `duration` minutes, `logged_by` uuid, `description`, `created_at` |
| relations | `work-items/<wid>/relations/` BARE (upstream) | keys `blocking, blocked_by, duplicate, relates_to, start_before, start_after, finish_before, finish_after`, each `[{ issue_id }]` |
| inline images | `<image-component src="<asset uuid>">` in `description_html`; download via `GET /api/v1/workspaces/<slug>/assets/<asset_id>/` → `{ asset_url, asset_name, asset_type }` | presigned URL, resolve at download time |
| pages | `pages` PAGINATED, `?archived=true` for archived (fork only) | `id, name, description_html, parent_id, archived_at, owned_by`; only public pages and the key owner's private ones are visible |

A fork-only endpoint that answers 404 means an upstream Plane: the adapter returns `[]` for it
(throw `PlaneNotFoundError` from `getJson` on 404 and catch it in exactly those reads), so the
import goes on.

### Task 9: Milestones, modules and epic types through the import pipeline

**Files:**
- Modify: `apps/worker/src/{canonical,reader,import-store,import-worker}.ts`, `apps/worker/src/__tests__/integration/import-create.test.ts` (or a new `import-milestones.test.ts` beside it), `packages/db/src/schema/app.ts` only if `import_record.kind` is a checked enum (add `'milestone' | 'module'` to it and generate a migration)
- Modify: `apps/web/src/features/settings/components/import-export/SettingsImportExportJobCounts.tsx` and the api job DTO if counts are listed per kind

**Interfaces — Produces:**
- `CanonicalMilestone { sourceId: string; title: string; description: string; targetDate: string | null }`.
- `CanonicalModule { sourceId: string; name: string; description: string; status: 'backlog' | 'planned' | 'in_progress' | 'paused' | 'completed' | 'canceled'; leadEmail: string | null; startDate: string | null; targetDate: string | null }`.
- `CanonicalIssueType.isEpic?: boolean`.
- `CanonicalIssue.milestoneSourceId?: string | null`, `CanonicalIssue.moduleSourceIds?: string[]`.
- `CanonicalRelation.kind` adds `'start_before' | 'finish_before'` (stored kinds only: the adapter turns `start_after`/`finish_after` into the swapped stored row, as it already does for `blocked_by`).
- `SourceReader.listMilestones?(): Promise<CanonicalMilestone[]>`, `SourceReader.listModules?(): Promise<CanonicalModule[]>`.
- store: `createLocalMilestoneAndRecord(jobId, projectId, m)` reuses a milestone with the same title in the project; `createLocalModuleAndRecord(jobId, projectId, m)` reuses by name (unique); `lead` kept only when the email matches a project member. Issue types: an existing reuse keeps its `is_epic`; a new one takes `isEpic`.
- Create phase: in the `meta` step that already makes states, labels, cycles, types and initiatives, also make milestones and modules; each issue gets `milestone_id` and its `issue_module` rows from `import_record`. Link phase writes the two new relation kinds through the same code as `blocks`.

- [ ] **Step 1: Failing integration tests** (fake `SourceReader` as the existing import tests do): `imports milestones and links issues to them`; `imports modules with membership, status and a matched lead`; `a second job reuses milestones and modules by name`; `an epic issue type keeps is_epic`; `start_before and finish_before relations are created`; `a reader without listMilestones/listModules imports the rest` (Linear/Trello fakes).
- [ ] **Step 2:** Run `cd apps/worker && bun test --env-file=../../.env.test src/__tests__/integration`. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run worker unit + integration tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat(worker): import milestones, modules and epic types`.

### Task 10: Plane adapter reads the fork's work model

**Files:**
- Modify: `apps/worker/src/plane-adapter.ts`, `apps/worker/src/__tests__/unit/plane-adapter.test.ts`

**Interfaces — Consumes:** Task 9's canonical types and reader methods. **Produces** in `PlaneReader`:
- `listMilestones()` walks `milestones` (404 → `[]`).
- `listModules()` walks `modules/` and `archived-modules/`, maps `in-progress → in_progress`, `cancelled → canceled`, `lead` uuid → member email. Module membership: walk each module's `module-issues/` once per job and keep a `Map<issueId, moduleId[]>` on the reader instance (as `members()` is cached), so `toCanonicalIssue` can fill `moduleSourceIds`.
- `listIssueTypes()` reads `work-item-types` (404 → `[]`) with `isEpic: is_epic`.
- `toCanonicalIssue` fills `typeSourceId: type_id`, `milestoneSourceId: milestone_id`.
- `RELATION_KIND_MAP` adds `start_before`, `finish_before`; `start_after`/`finish_after` swap the issues the way `blocked_by` does; the comment that says they are dropped goes.
- `listIssueWorklogs(id)` reads `work-items/<id>/worklogs` (404 → `[]`): `minutes: duration`, `spentOn: created_at.slice(0,10)`, `note: description || null`, `authorEmail` from `logged_by`.
- `listCustomFields()` and per-issue values: map `TEXT` (single-line) → `text`, `TEXT` multi-line → `markdown`, `DECIMAL` → `number`, `BOOLEAN` → `boolean`, `DATETIME` → `date`, `URL` → `url`, `EMAIL` → `text`, `OPTION` → `select` or `multi_select` when `is_multi` (option names in `sort_order`), `RELATION`/`USER` → `member` (value = email). `RELATION`/`ISSUE` and `FILE` are skipped (documented in Task 12). Values are read per property per issue only for properties that exist; a 404 value means none. Replace the hardcoded `customFields: []` and drop the obsolete comment above `PlaneNotFoundError`.

- [ ] **Step 1: Failing unit tests** with a stubbed `pinnedFetch` response table (follow the existing test file): milestone list across two pages; 404 on `milestones` → `[]`; module status mapping and membership; `start_after` arrives as a swapped `start_before`; worklog mapping; one test per custom field type mapping, `is_multi` option, 404 value → no value; `is_epic` type.
- [ ] **Step 2:** Run `cd apps/worker && bun test src/__tests__/unit/plane-adapter.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run worker unit tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat(worker): read milestones, modules, types, fields and work logs from Plane`.

### Task 11: Inline images and pages

**Files:**
- Modify: `apps/worker/src/plane-adapter.ts`, `apps/worker/src/inline-attachments.ts` (only if a helper is missing), `apps/worker/src/{canonical,reader,import-store,import-worker}.ts`, tests in `__tests__/unit` and `__tests__/integration`

**Interfaces — Produces:**
- Inline images: `htmlToMarkdown` turns `<image-component src="<uuid>" ...>` (and `<img src>` pointing at `/api/assets/v2/...<uuid>`) into `![](<attachmentLink('inline:<uuid>')>)`. `listIssueAttachments` adds one `CanonicalAttachment` per distinct inline uuid found in the issue's description and comments (`sourceId: 'inline:<uuid>'`, filename from the later resolve, `sizeBytes: 0`). `resolveAttachmentDownload(owner, 'inline:<uuid>')` calls `GET /api/v1/workspaces/<slug>/assets/<uuid>/` and returns `{ url: asset_url }`; a 400/403/404 there throws `AttachmentRejectedError` (skipped, the link keeps its text). The existing Attachments phase then stores the file and rewrites the link.
- Pages: `CanonicalPage { sourceId; title; bodyMarkdown; parentSourceId: string | null; archivedAt: string | null; ownerEmail: string | null; createdAt; updatedAt }`, `SourceReader.listPages?(): Promise<CanonicalPage[]>`; Plane reads `pages` and `pages?archived=true` (404 → `[]`). The worker writes them as `project_document` rows in a `pages` step at the end of Create (after issues, before Link), parent links resolved from `import_record` in a second pass over the job's page records, reuse by `(project_id, title, parent)`. Before writing the row, read how `apps/api/src/modules/documents/service.ts` creates a page from markdown (the MCP `save_document` path) and store the same columns (`content` markdown; `content_json` the way that path leaves it); a cross-reference `KEY-123` inside a page is rewritten in Rewrite like a comment. Images inside a page keep their original link (documented loss in Task 12).

- [ ] **Step 1: Failing tests:** unit — `htmlToMarkdown` keeps an inline image as an attachment link; `listIssueAttachments` lists inline uuids once each; inline resolve uses the workspace assets endpoint. Integration — `an inline image is downloaded and the description points at the stored file` (S3 test store, as `import-store.test.ts` does); `pages are imported into Docs with their nesting and archived state`; `a second job reuses pages by title`.
- [ ] **Step 2:** Run the worker tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run worker unit + integration tests; open an imported page through the api in a quick api test or by reading it with `GET /documents/:id` to confirm it renders its content. Expected: PASS.
- [ ] **Step 5:** Commit `feat(worker): import inline images and Plane pages`.

### Task 12: Docs and the whole gate

**Files:** `docs/importing-from-plane.md`, `docs/dev/plane-import.md`, `docs/dev/plane-import-source-notes.md` (new "Fork endpoints" section with the table above), `docs/dev/import-worker.md` (canonical list), a short `docs/milestones-and-modules.md` user page only if `docs/` has user pages for cycles/initiatives (follow what exists).

- [ ] **Step 1:** Update the docs to the final state: what the Plane import brings now; what it still leaves out — **activity history, reactions and Plane's custom relation definitions are not imported** (the importer creates the current state; Plane's `activities/` feed has no destination that keeps its authors and times without forging history), relation-to-issue and file custom properties, images inside pages, private pages of other users.
- [ ] **Step 2:** Run the full gate: `bun run typecheck`, `bun run lint`, `bun run format:check`, `bun run test` (in the background; it takes minutes). Expected: all PASS.
- [ ] **Step 3:** Commit `docs: describe the Plane import of milestones, modules, types and pages`.
