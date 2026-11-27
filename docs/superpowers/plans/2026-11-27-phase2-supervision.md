# Phase 2: Supervision — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the fork the supervision features our team uses in Plane P6: a Brief home (done / blocked / needs me across projects, optional AI summary), first-class blocked (blocked-by, waiting on a person or thing, stale), decision requests answerable in-app and from Slack buttons, project updates with health and a predicted finish date, a priority inbox, and a Slack app (daily brief DM, due and overdue milestone alerts, decision buttons).

**Architecture:** One new api module `apps/api/src/modules/supervision/` split by concern (`waiting.ts`, `blocked.ts`, `decisions.ts`, `project-updates.ts`, `brief.ts`, `brief-summary.ts`, `slack-interactivity.ts`, `slack-digest.ts`) with `index.ts` / `model.ts` / `service.ts` per the api rules, new tables in `packages/db/src/schema/app.ts`, web features `features/brief/` and additions to `features/issue/`, `features/inbox/` and project pages. Decision notifications reuse the notification outbox (new type `decision`, Slack Block Kit buttons via an optional `blocks` field on the delivery payload). Daily Slack DMs run as an api background loop that sends directly to Slack. Every new route carries `mcpTool(...)`, so MCP and internal agents get the same tools.

**Tech Stack:** Bun, Elysia + TypeBox, Drizzle + Postgres, Next.js App Router, react-query, next-intl, Mastra (AI summary), Slack Web API + interactivity.

**Spec:** Plane P6 as built — `/Users/ujjwalsittu/Library/Application Support/Claude/side-session-notes/local_c3349f47-61ea-44f5-82e8-f0f00f280b89/plane-p6-supervision-spec.md` (exact rules, cited to the Plane code). Building blocks in this repo — `.../itsaplan-supervision-building-blocks.md` in the same folder. Read both.

## Global Constraints

- Follow `AGENTS.md` and the `AGENTS.md` of every app/package you touch. They override this plan where they conflict.
- Bun only. One api test file: `cd apps/api && bun test --env-file=../../.env.test <path>`; worker the same; never two DB suites at once.
- Schema change → `bun run db:generate` → `bun run db:migrate && bun run db:migrate:test`. Revision triggers appended to the generated SQL as in `packages/db/AGENTS.md`.
- Keep changes additive (new files over edits; new lines next to existing equivalents).
- Open = column `state_type` in `backlog|unstarted|started`; done = `completed`. Visibility = `readableProjectIds(userId, [['work_items','read']], { mcpOnly })` plus `boundProjectId` narrowing, as `GET /issues` does.
- Access: waiting-on and decisions use the issue entity guard (`workItem: 'read'` to read, `'edit'` to write); project updates read `['work_items','read']`, create `['work_items','edit']`. A decision may be asked only of a human project member (a `project_member` row whose user is not an agent bot user); only that person answers; the asker or the asked person withdraws.
- Web strings in all 14 locales (English text allowed); new namespaces in `coreMessages`. Logical CSS utilities. Readers see values, never disabled controls. Every write toasts.
- Commits `type(scope): summary`; never Co-Authored-By or any Claude/Anthropic attribution; never `--no-verify`; the pre-commit hook is not active on this machine, so run `bunx eslint --flag v10_config_lookup_from_file --fix --no-warn-ignored <files>` and `bunx prettier --ignore-unknown --write <files>` before each commit. Do not push.
- Each task ends green on its own tests, `bun run typecheck`, `bun run lint`.

## Rulings made for this plan (from the spec's open points)

- Stale = an open issue in a `started` column with no `issue_activity` row (and no comment) for 7 days; constant `STALE_DAYS = 7`, not configurable (as in Plane).
- Brief scope is account-wide (all readable projects in all workspaces). `since` = `max(brief_visit.last_seen_at, now - 7 days)`, else `now - 24 h`.
- AI summary: opt-in per user. The user picks one internal AI agent they can use (`user_preference.brief_summary_agent_id`, nullable); the summary calls that agent's model and credential with the fixed system prompt from the spec (not the agent's own instructions), cached 1 h in memory per (user, input hash), and returns `{ text: null, itemIds: [] }` on any failure or when unset. Its tokens are recorded like an agent chat's usage if `agents/chat-usage.ts` allows a thread-less entry; otherwise they are logged only (documented).
- Predicted finish (per project): `open` = open issues not archived; `done14` = issues that entered a `completed` column in the last 14 days (from `issue_status`); `null` if `done14 = 0`; today if `open = 0`; else `today + ceil(open * 14 / done14)` days. Health shown = latest project update's health; with no update, `at_risk` if `predictedFinish > target` else `on_track`, where target = the latest `target_date` among the project's milestones that still have open issues (none → `on_track`).
- Priority inbox = `GET /notifications?priority=action`: unread, not snoozed, `type in ('mentioned','assigned','decision')`, newest first.
- Slack: the signing secret is a new optional field `signingSecret` in the existing encrypted Slack app config (instance and workspace). Slack users are mapped through the existing `user_slack_account` links (Sign in with Slack); no email lookup. Daily brief DM at local 09:00 (`user_preference.timezone`); milestone alert DM once per local day for milestones due today, tomorrow or overdue with open issues; both deduped per user per local date in `brief_visit`.
- The "Ask the workspace" box, agent approvals and Slack slash commands are phase 4, not here.

## Review Focus

- A user never sees an issue, decision, milestone or project of a project they cannot read, in the Brief, the summary input, Slack DMs, or MCP (`boundProjectId` inside an agent run). Tests in Tasks 2-5.
- A Slack interactivity request with a bad or old signature, an unknown team, or a Slack user with no link is refused and answers nothing; a second click on an answered decision says "Already answered". Tests in Task 6.
- Answering is idempotent under a race (409 on the second answer), and an answer by anyone but the asked person is 403, including through MCP. Tests in Task 3.
- The daily DM and milestone alert are sent at most once per user per local day even with two api replicas. Test in Task 6.
- The AI summary never fails the Brief and never sends issue text from projects the user cannot read. Test in Task 5.

---

### Task 1: Schema and migration

**Files:** `packages/db/src/schema/app.ts`, generated migration, `packages/db/src/domains/slack.ts` (config type only).

**Produces** (drizzle names → SQL):
- `issueWaiting` → `issue_waiting`: `id serial`, `issue_id → issue cascade`, `waiting_on_user_id text null → user set null`, `waiting_on_text text not null default ''`, `note text not null default ''`, `created_by_user_id text null → user set null`, `created_at`, `resolved_at timestamptz null`; partial unique index one open row per issue (`where resolved_at is null`); CHECK `waiting_on_user_id is not null or length(waiting_on_text) > 0`. Trigger `rev_issue_child('issue_id','board')`.
- `decisionRequest` → `decision_request`: `id serial`, `project_id → project cascade`, `issue_id → issue cascade`, `asked_user_id text not null → user cascade`, `asked_by_user_id text null → user set null`, `question text not null`, `options jsonb not null default '[]'` (string[]), `status text not null default 'open'` CHECK `open|answered|withdrawn`, `answer text not null default ''`, `answered_by_user_id text null → user set null`, `answered_at timestamptz null`, `created_at`, `updated_at`; index `(asked_user_id, status)`, index `(issue_id)`. Trigger `rev_issue_child('issue_id','detail')`.
- `projectUpdate` → `project_update`: `id serial`, `project_id → project cascade`, `health text not null` CHECK `on_track|at_risk|off_track`, `body text not null default ''` (markdown), `author_user_id text null → user set null`, `created_at`; index `(project_id, created_at desc)`.
- `briefVisit` → `brief_visit`: `user_id text pk → user cascade`, `last_seen_at timestamptz null`, `slack_brief_sent_on date null`, `slack_alerts_sent_on date null`.
- `userPreference.briefSummaryAgentId` → `brief_summary_agent_id int null → ai_agent.id set null`.
- `notification_type_check` adds `'decision'`; `notification.decision_id int null → decision_request cascade` (a decision notification has `issue_id` set too, so the existing exactly-one check stays).
- `SlackApp` / config type gains optional `signingSecret?: string` (stored inside the existing encrypted blob; no migration).

- [ ] Add the tables/columns with one comment each in the neighbours' style; generate; append the two triggers; migrate dev and test; typecheck; commit `feat(db): add waiting-on, decisions, project updates and brief visits`.

### Task 2: Waiting-on and blocked

**Files:** create `apps/api/src/modules/supervision/{index,model,service}.ts`, `waiting.ts`, `blocked.ts`, `__tests__/integration/waiting.test.ts`, `blocked.test.ts`; modify `planner.ts`, `app.ts` (tag `Supervision`), issue detail DTO in `modules/issues` (`waiting: WaitingResponse | null`).

**Produces:**
- `WaitingResponse { id, issueId, waitingOnUserId: string | null, waitingOnName: string | null, waitingOnText: string, note: string, since: string }`.
- `GET /issues/:issueId/waiting` (read) → `WaitingResponse | null` — MCP `get_issue_waiting`.
- `PUT /issues/:issueId/waiting` (edit) body `{ waitingOnUserId?: string | null, waitingOnText?: string (≤255), note?: string (≤2000) }` → upsert the open row; 400 unless a user (a project member) or non-empty text — MCP `set_issue_waiting`.
- `DELETE /issues/:issueId/waiting` (edit) → sets `resolved_at`, 204 — MCP `clear_issue_waiting`.
- `blockedIssues(userId, projectIds): Promise<BlockedRow[]>` with `BlockedRow { issue: SupervisionIssueRef, reasons: { kind: 'blocked_by' | 'waiting_on' | 'stale', detail: string, since: string, hidden?: boolean }[] }` and `SupervisionIssueRef { id, identifier, title, projectId, projectKey, stateType, columnName, priority, dueDate, milestoneId }` (export the ref builder for Tasks 3-5). `blocked_by`: an unfinished, unarchived blocker (`issue_link` kind `blocks`, target = issue); detail `"<KEY>-<n> <title>"` when the blocker's project is readable, else `""` with `hidden: true`. `stale` per the ruling.
- `GET /blocked` (cross-project, `requiresPermission(['work_items','read'])`) → `BlockedRow[]` — MCP `list_blocked_issues`.

- [ ] Failing tests: set/replace/clear waiting (person, text, both empty → 400, non-member user → 400), GET null when none, non-member 403; blocked list shows a blocks relation, hides an unreadable blocker's text, drops a finished blocker, includes waiting, marks a started issue with 7-day-old activity stale and not a backlog one (set `created_at` of activity rows in the DB — the only state the API cannot produce), excludes other users' unreadable projects. Run, implement, run issues + supervision tests, commit `feat(api): track what an issue waits on and list blocked issues`.

### Task 3: Decision requests

**Files:** `apps/api/src/modules/supervision/decisions.ts`, routes in `index.ts`, `__tests__/integration/decisions.test.ts`; `modules/notifications/service.ts` (+ `notifyDecision`), `notifications/outbound.ts` (decision payload with Slack `blocks`), webhooks events if `modules/webhooks/service.ts` lists event names (`decision.created|answered|withdrawn`, payload ids + status only).

**Produces:**
- `DecisionResponse { id, projectId, issue: SupervisionIssueRef, askedUserId, askedByUserId, question, options: string[], status, answer, answeredByUserId, answeredAt, createdAt }`.
- `GET /issues/:issueId/decisions?status=` (read) — MCP `list_issue_decisions`.
- `POST /issues/:issueId/decisions` (edit) `{ askedUserId, question (1..2000), options?: string[] (≤10, each 1..255, trimmed) }` → 201; asked user must be a human project member (400) — MCP `ask_decision`. Adds the asker as an issue watcher; creates a `decision` notification for the asked user (in-app + outbound; Slack payload carries Block Kit: a section with the question and an issue link, then one button per option `action_id = decision:<id>:<index>`, or a single "Answer in It's a Plan" URL button when there are no options).
- `POST /decisions/:decisionId/answer` `{ answer (1..5000) }`: 403 unless caller is the asked user and still a project member; 400 if options exist and the answer is not one of them; 409 "Decision already <status>" when not open (checked inside a transaction with `FOR UPDATE`). On success: status answered, answer fields, mark its notifications read, create an issue comment by the answerer `**Decision:** <answer>\n\n> <question>` through the normal comment service (so watchers, mentions, webhooks fire) — MCP `answer_decision`. `answerDecision(decisionId, userId, answer)` is exported for Task 6.
- `POST /decisions/:decisionId/withdraw`: asker or asked person; 409 when not open; marks notifications read — MCP `withdraw_decision`.
- `GET /decisions?status=open` (default open): decisions asked of the caller in readable projects, newest first — MCP `list_my_decisions`.

- [ ] Failing tests for each rule above (incl. concurrent double answer → one 200 one 409, MCP-style call by a non-asked user 403, notification row created with type decision, outbound slack payload has the buttons, comment created on answer). Implement, run supervision + notifications + webhooks tests, commit `feat(api): ask, answer and withdraw decision requests`.

### Task 4: Project updates, health and predicted finish

**Files:** `apps/api/src/modules/supervision/project-updates.ts`, `project-health.ts` (pure functions + query), routes, tests `project-updates.test.ts` and `__tests__/unit/project-health.test.ts`.

**Produces:**
- `ProjectUpdateResponse { id, projectId, health, body, author: { id, name } | null, createdAt }`.
- `GET /projects/:projectKey/updates` (work_items read; latest 100 newest first) — MCP `list_project_updates`; `POST /projects/:projectKey/updates` (work_items edit) `{ health, body (≤20000) }` → 201 — MCP `create_project_update`.
- `predictFinish({ open, done14, today }): string | null` and `projectHealth({ latestUpdateHealth, predictedFinish, target }): Health` (pure, unit-tested with the ruling's formula); `projectHealthRows(userId, projectIds)` → `{ projectId, projectKey, projectName, health, latestUpdate: { health, excerpt (160 chars plain), createdAt, author } | null, predictedFinish, target }[]` for Task 5.
- `GET /projects/:projectKey/health` → one row — MCP `get_project_health`.

- [ ] Failing tests (unit formula edges: done14 0 → null, open 0 → today, rounding up; health fallback at_risk vs on_track, latest update wins; integration create/list/validation/403). Implement, commit `feat(api): post project updates and predict a finish date`.

### Task 5: Brief and priority inbox

**Files:** `apps/api/src/modules/supervision/brief.ts`, `brief-summary.ts`, routes, tests `brief.test.ts`, `brief-summary` unit test; `modules/notifications` (priority filter); `modules/user-preferences` (`startPage` adds `'brief'`; `briefSummaryAgentId` get/set with access check that the user can use that agent).

**Produces:**
- `GET /brief` → `{ since, generatedAt, needsMe: NeedsMeRow[], blocked: BlockedRow[], done: DoneGroup[], milestonesDue: MilestoneDueRow[], projects: ProjectHealthRow[] }` per the spec section 1 with these names: `NeedsMeRow { issue, why: 'decision' | 'mentioned' | 'assigned', decisionId: number | null, due: string | null, overdue: boolean }` (rank decision > mentioned (unread mention notification ≤14 days, not snoozed) > assigned; overdue first, then soonest due, undated last); `DoneGroup { projectId, projectKey, items: { issue, completedAt, by: { id, name, isAgent } | null }[] }` (issues that entered a completed column after `since`, from `issue_status`; `isAgent` = the user is an `ai_agent` bot user); `MilestoneDueRow { id, title, projectKey, targetDate, open, total, assignedToMeOpen }` (target ≤ today+7 in the user's timezone, open > 0); projects as Task 4 (included when open > 0 or an update in 30 days) — MCP `get_brief`.
- `POST /brief/seen` → `{ lastSeenAt }`.
- `GET /brief/summary` → `{ text: string | null, itemIds: string[] }` — not an MCP tool.
- `GET /notifications?priority=action` per the ruling; MCP `list_notifications` gains the param through its schema.

- [ ] Failing tests: each section's inclusion rule and order; unreadable project excluded everywhere (including the summary input — test the pure `summaryInput(brief)` builder); since window; seen; summary returns nulls with no agent set and when the model call throws (inject the model call); priority filter. Implement, commit `feat(api): add the Brief and the priority inbox`.

### Task 6: Slack app — interactivity, daily brief DM, milestone alerts

**Files:** `apps/api/src/modules/supervision/slack-interactivity.ts`, `slack-digest.ts`, `slack-client.ts` (small `postSlack(botToken, method, body)` with retryable-error classification copied from the worker's `sendSlack` rules); `apps/api/src/background.ts` (new loop `slack-digest`, every 5 minutes); `modules/slack` + `modules/god` + `modules/workspaces` settings models (accept and redact `signingSecret`); `packages/db/src/schema/app.ts` `DeliveryPayload` gains optional `blocks`; `apps/worker/src/notification-send.ts` `sendSlack` passes `blocks` when present; tests.

**Produces:**
- `POST /slack/interactivity` (no session, excluded from the CSRF origin guard the way other server-to-server routes are — find how `onRequest` exempts webhook receivers): verify `X-Slack-Signature` = `v0=` + HMAC-SHA256(signingSecret, `v0:<ts>:<raw body>`) with `|now - ts| ≤ 300 s` and constant-time compare against the signing secret of the Slack app whose `slackTeamId` equals `payload.team.id` (workspace app first, then instance app); 401 on failure. Handle `block_actions` with `action_id` `^decision:(\d+):(\d{1,3})$`; map `payload.user.id` + team to a user via `user_slack_account`; no link → ephemeral "Link your Slack account in It's a Plan first."; call `answerDecision` as that user; reply to `response_url` (must start with `https://hooks.slack.com/`) by replacing the message with the question + "Answered: <answer>" or "Already answered: <answer>" on 409; always 200 otherwise.
- `runSlackDigest(now)`: for every user with a Slack link whose Slack app is configured: when local time (user timezone) is ≥ 09:00 and `slack_brief_sent_on` < local today, claim with a conditional `UPDATE ... RETURNING` (replica-safe), build the brief (Task 5 `briefFor`), send one DM (Block Kit: header counts, sections Needs you / Blocked / Done / Milestones due, top 5 each, "Open Brief" button to `${APP_URL}/brief`), skip empty briefs; restore the claim if sending fails. Same claim pattern with `slack_alerts_sent_on` for milestone alerts (due today, tomorrow, overdue; one DM listing up to 5). Pure builders `briefBlocks(brief)` and `milestoneAlertBlocks(rows, today)` unit-tested.
- Settings: `signingSecret` accepted on PUT, never returned (only `hasSigningSecret: boolean`).

- [ ] Failing tests: signature valid/invalid/stale/unknown team (401), unlinked user ephemeral, decision answered via click, second click "Already answered", non-asked user's click refused; digest claims once under two concurrent calls, respects timezone and 09:00, skips empty, restores claim on failure (inject the Slack client); builders. Implement, run supervision + slack + notifications + worker notification tests, commit `feat(api): Slack decision buttons, daily brief and milestone alerts`.

### Task 7: Web — issue supervision panel

**Files:** `apps/web/src/lib/api/endpoints/supervision.ts`, `apps/web/src/services/supervision.service.ts`, `apps/web/src/features/issue/components/detail/IssueSupervision*.tsx` (waiting-on row with set/clear, decisions list with ask form, answer (option buttons or text), withdraw), mounted in the issue detail; activity text for decision comments needs nothing (it is a comment). Messages `supervision.json` (new namespace, all 14 locales).

- [ ] Unit test first for a pure helper (e.g. `decisionAnswerMode(options)`); implement; typecheck, lint, web tests; commit `feat(web): show waiting-on and decisions on an issue`.

### Task 8: Web — Brief page

**Files:** route `apps/web/src/app/(…)/brief/page.tsx` at the account level (find where account-wide pages such as `/settings/account` or `/inbox` live; the Brief is not under a project), `apps/web/src/features/brief/BriefPage.tsx` + components (summary block, Needs me with inline decision answer, Blocked with reasons, Done grouped by project, Milestones due strip, Projects strip with health and predicted finish, "Mark all as seen"), sidebar/header entry, `startPage` option "Brief" in account preferences, summary agent picker in account preferences (lists agents the user can use; "Off" by default), messages `brief.json`.

- [ ] Unit tests for pure grouping/format helpers first; implement; typecheck, lint, web tests; commit `feat(web): add the Brief`.

### Task 9: Web — project updates, priority inbox, Slack settings

**Files:** project updates: a "Updates" section on the project overview/settings-free page that members see (find the project home; if none, a tab next to Dashboards) with health badge, predicted finish, list and post form; priority inbox: a "Needs action" tab/filter in `features/inbox` using `priority=action`; Slack settings forms (god + workspace) gain a "Signing secret" field (write-only, shows set/unset) and show the interactivity URL `${API_URL}/slack/interactivity` to paste into the Slack app; messages in all locales.

- [ ] Unit test first for any pure helper; implement; typecheck, lint, web tests; commit `feat(web): project updates, needs-action inbox and Slack signing secret`.

### Task 10: Docs and the whole gate

- [ ] Add `docs/supervision.md` (user/admin: the Brief, waiting-on, stale rule, decisions, project updates and the forecast formula, priority inbox, Slack app setup: scopes `chat:write`, `im:write`, interactivity URL, signing secret, daily DM time and timezone) and a dev note in `docs/dev/` for the background loop and the signature check; link both from the docs index if one exists. Run `bun run typecheck`, `bun run lint`, `bun run format:check`, `bun run test` (background). Commit `docs: describe supervision and the Slack app`.
