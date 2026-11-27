# Our edition and Pro-parity features — Roadmap and Phase E0 plan

> **For agentic workers:** Phase E0 below is a full implementation plan (REQUIRED SUB-SKILL: superpowers:subagent-driven-development). Each later phase (E1-E9) gets its own detailed plan in this folder when it starts; this file fixes its scope, the hooks it uses and the order.

**Goal:** Build our own versions of the features Community shows as "Available in Cloud and self-hosted Pro", plugged into the same extension points the Community code exposes, so they replace the previews cleanly and upstream rebases stay cheap.

**Architecture:** An edition of our own, loaded through Community's public hooks:
- web: `apps/web/src/edition/index.ts` = `export * from '../ce'` plus our overrides; the `@/cloud` path in `apps/web/tsconfig.json` points at it (one-line upstream edit);
- api: `apps/api/src/edition/extensions.ts` (all `set*` calls, `extendAuth`, `setPermissionExtensions`, `setExtraIntegrations`) and `apps/api/src/edition/index.ts` (imports extensions, `app.use(ourRoutes)`, then the same three statements as `apps/api/src/index.ts`);
- worker: `apps/worker/src/edition/index.ts` (register our import sources, then `startWorkers()`);
- database: our own drizzle schema in `apps/api/src/edition/db/`, migrations applied through `BUILD_MIGRATIONS_DIR` (tracked in `__build_migrations`), never added to `packages/db/src/schema`;
- deploy: a compose overlay `docker-compose.edition.yml` that sets `command:` for api/worker/migrate and `BUILD_MIGRATIONS_DIR`; our images build the same Dockerfiles.

**Spec:** Extension-point map `…/side-session-notes/local_c3349f47-61ea-44f5-82e8-f0f00f280b89/itsaplan-extension-points.md` (every hook with file:line and contract, and what each preview shows).

## Rules

- Everything is our own implementation from the public AGPL code. We never fetch, copy or reconstruct Pro source. Preview components only tell us the intended shape.
- New features go in `edition/` folders; an upstream file is edited only where no hook exists (listed per phase).
- Phases 1-2 stay in core (ruling in the consolidation plan).
- Each phase: plan → subagent-driven execution → per-task reviews → whole-branch review → security audit → fix wave → push and staging deploy on Ujjwal's go.

## Order (value to our team first, cheap proofs early)

| Phase | Feature | Hooks | Upstream edits | Notes |
|---|---|---|---|---|
| E0 | Edition scaffold + SCIM page + Exa search | `@/cloud`, `setWorkspaceScim`, `setExtraIntegrations` | `apps/web/tsconfig.json` path | proves the scaffold end to end |
| E1 | Workspace dashboard + extra agent analytics | `useWorkspaceSections`, `AgentAnalyticsExtras`, `app.use` | none | reuses Brief/health/analytics queries |
| E2 | AI budgets | `setRunRefusal`, `setRunAdmission`, `setLimitsProvider`, `useWorkspaceSections` | none | spend from `model_price` + traces |
| E3 | Audit log (workspace + god) | `setRequestTracker`, `extendAuth` hook for sign-ins, `useWorkspaceSections`, `godSections` | none | own table, retention setting |
| E4 | Own HTTP agent tools | `setToolSource`, `useToolSources` | none | SSRF via `@repo/net` `pinnedFetch`, secrets encrypted with `@repo/crypto` |
| E5 | Intake forms + portal (+ Plane P8 intake) | `PublicPage` `/p/…`, `useProjectSettingsSections` (`forms`), `useWorkspaceSections` (`portal`), `setCopySections`, `setWebhookEvents`, `setExtraEmailTemplates`, `setPermissionExtensions` | none | public routes outside `authContext`, captcha-free rate limits |
| E6 | Help desk | E5 + inbound email | inbound mail has no hook: an edition background loop polling IMAP (or a webhook route for a mail provider) | depends on E5 |
| E7 | Workflows (agents handing work to each other) | `setScheduleTypes`, `setScheduleOptionsCheck`, `setScheduleIssueFilter`, `queueScheduleRuns`, `setAgentBuild`, `setExtraActions`, `ScheduleDialog`, `useProjectSettingsSections` (`workflows`), `setCopySections` | none | merge with phase 4 (Plane P7 agent features: delegation, run log, guardrails, approval gates, loops) |
| E8 | Email domains + SSO | `setInviteEmailPolicy`, `setScimEmailPolicy`, `setRegistrationEmailPolicy`, `extendAuth` (better-auth SSO plugin, OIDC first, SAML second), `SignInPage`, `SignInExtras`, `setRegistrationAdmission` | none (plugin tables in our migrations via `extendAuth({schema})`) | low value for 3 people; before onboarding outside users |
| E9 | Jira and Asana importers | worker `registerImportSource`, `insertImportJob`, `useImportSources` | none | optional; we come from Plane |

Phase 3 (GitHub automations and Issues sync) and phase 4 (agent features) from the original task continue after E0-E2; E7 is built together with phase 4. Phase 5 (Plane P8) folds E5 intake forms. The "Team" tier announced for 5 December lists no new hooks in Community; revisit when its previews appear upstream.

---

## Phase E0: Edition scaffold, SCIM settings page, Exa search

### Task E0.1: Web edition entry
- Create `apps/web/src/edition/index.ts` (`export * from '../ce'`, explicit overrides only), `apps/web/src/edition/proEdition.ts` (`true`, hides Pro links), `messages.ts` (`cloudMessages` English tree for our strings, `loadCloudMessages(locale)` for others).
- Change the `@/cloud` path in `apps/web/tsconfig.json` to `./src/edition/index.ts`. Typecheck, lint, web tests; the app behaves as Community except `proEdition`.
- Commit `build(web): load our edition through the @/cloud alias`.

### Task E0.2: API and worker edition entries, our migrations
- `apps/api/src/edition/extensions.ts` (empty setter calls file), `apps/api/src/edition/index.ts` (imports extensions, `app.use(editionRoutes)`, listen, `startJobEnvMove('api')`, `startBackgroundJobs()`), `apps/api/src/edition/routes.ts` (an Elysia instance, empty for now).
- `apps/api/src/edition/db/schema.ts` + `drizzle.edition.config.ts` + scripts `db:generate:edition`, migrations folder `apps/api/src/edition/db/drizzle`; `BUILD_MIGRATIONS_DIR` set in `.env`/`.env.test` locally and in the compose overlay; `bun run db:migrate` applies both.
- `apps/worker/src/edition/index.ts` (no sources yet, `startWorkers()`).
- Test helpers: the api test preload must load `edition/extensions.ts` and mount `editionRoutes` so tests run against the edition app (find `src/__tests__/preload.ts` and helpers/app.ts).
- Commit `build: add api and worker edition entries and their migrations`.

### Task E0.3: Deploy overlay and images
- `docker-compose.edition.yml` overlay: `command:` for `migrate`, `api`, `worker` to the edition entries; `BUILD_MIGRATIONS_DIR`. Update `custom-images.yml` if the image CMDs should default to the edition entries (preferred: set CMD via compose `command:` in the Coolify service, no Dockerfile edit).
- Update the staging Coolify compose (after Ujjwal's go) to the overlay's commands.
- Commit `build: run the edition entries in our deploys`.

### Task E0.4: Workspace SCIM settings page
- `setWorkspaceScim(true)` in `extensions.ts`; edition `useWorkspaceSections` wraps the ce hook and replaces the `scim` entry's `Component` with a wrapper that loads the workspace SCIM settings and renders the existing `WorkspaceScimSettings`.
- Tests: api guard now allows `/workspaces/:id/scim*` for owners (existing SCIM tests run against the edition app); web unit for the swap helper.
- Commit `feat: workspace SCIM settings`.

### Task E0.5: Exa web search integration
- `setExtraIntegrations([...])` with an `exa` integration built from `lockedListing('exa')`: tools `exa_search`, `exa_contents`, `exa_answer` implemented with `pinnedFetch` to `https://api.exa.ai`, credential `apiKey` (encrypted like other integration credentials).
- Tests with a stubbed fetch; the locked listing disappears from the catalog.
- Commit `feat: Exa web search tools for agents`.

### Task E0.6: Gate, docs, review
- `docs/edition.md` (how the edition loads, how to add a feature, deploy overlay, `BUILD_MIGRATIONS_DIR`); full gate; whole-branch review; security audit; fix wave.
