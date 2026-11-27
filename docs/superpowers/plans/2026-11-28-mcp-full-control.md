# MCP full control — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. One implementer at a time; `git add` by path.

**Goal:** An authenticated AI agent (personal or agent API key, or MCP OAuth token) can do through MCP everything its user can do in the web app, except account security, device linking, realtime plumbing and secret reveal.

**Architecture:** No new mechanism. A route becomes a tool by adding `mcpTool('name')` to its `detail` (`apps/api/src/mcp/generate.ts`); `mcp/dispatch.ts` runs the call through `app.handle`, so the existing guards, permission matrix and project/team MCP toggles apply. Each tagged route needs a `description` written for an agent (what it does, required ids, what it returns). Instance-admin (`/god/*`) tools are listed only when an instance setting enables them.

**Spec:** MCP coverage audit (summary in this plan). Baseline: 269 tools.

## Rules

- Tool names: `verb_noun` snake case, matching existing tools (`list_teams`, `create_project`, `add_issue_watcher`). Before tagging, grep `mcpTool('` for a tool that already does the same thing; do not add a duplicate.
- Each new tool gets at least one integration test that calls it through `POST /mcp` (`tools/call`) with an API key, plus one refusal test per wave (a user without the permission, or a project with MCP off). Find the existing MCP test helpers in `apps/api/src/mcp/__tests__`.
- Descriptions are plain, literal English. They say which permission is needed when it is not obvious.
- Check `mcp/catalog.ts` `PRIMARY_TOOLS`: add a tool there only if an agent would need it on most tasks.
- Update the MCP tool list in the docs if one exists (`docs/` grep for an existing tool name such as `list_teams`).

## Stays excluded (considered and rejected because…)

- `PATCH /teams/:teamId/mcp`: it governs MCP access itself.
- `/api/auth/*`, `.well-known/*`, connected apps, user preferences, avatar upload: account security and personal settings; better-auth refuses API keys on purpose.
- Push, Slack and Telegram account linking: bound to a browser or a chat account.
- Token and secret minting or reveal: SCIM tokens, git webhook secret, god email/OIDC/Google/storage credentials, template-publisher code.
- SCIM `/Users`, `/Groups`: an identity-provider protocol, not a user API.
- Inbound webhooks, runner protocol (`claim`, `heartbeat`, `events`, `result`, `agent-chats`), SSE streams, document collaboration steps, `/sync/rev`, board read model, raw file streaming, multipart uploads already covered by upload tools, public share pages, UI-only reads (hotkeys, what's new, api-docs, version), `GET /link-previews`.

---

### Wave 1: Teams, workspaces, project settings
- teams: get team, members, projects, project options, get project, project members; create, update, delete team; copy, update, archive, restore, delete project (skip any already covered by a `projects` tool); update and remove member, leave team; get and update project defaults.
- workspaces: list, get, update, delete; managers routes; get and update Slack settings (no secret reveal: check the response is redacted).
- projects: get and update settings (feature toggles; `mcpEnabled` stays read-only), auto-archive, subtasks, estimates, search.
- Tests: create a project, archive and restore it, toggle a feature, update a member's role over MCP; refusal for a member without the permission.
- Commit `feat(api): team, workspace and project settings tools for MCP`.

### Wave 2: Work items and planning
- issues: bulk update, bulk labels, bulk archive, bulk delete; archived list, subtree, checklists, issue cycles, timeline and timeline items, feed grouped and counts; run a quick action (`POST issues/:id/actions/:actionId`); development links (repositories, pull requests, branches, add, add PR, remove); issue agent runs and run trace; watch and unwatch (only if `add_issue_watcher` does not cover the caller).
- views: favorite, hide, tab row. initiatives: favorites, options, counts, search, favorite, unfavorite, delete attachment. cycles completed and options, milestones and modules options, quick actions list.
- notifications: delete all, delete one, snooze. supervision: brief summary, mark brief seen. documents: for-you, access candidates; note-board access candidates; mention candidates (to resolve people by name).
- share: share and unshare issues, views and documents, list shared documents, list and revoke a project's shares (check the existing third-party names `share_issue` / `unshare_issue`).
- Commit `feat(api): bulk, planning and sharing tools for MCP`.

### Wave 3: Agents, integrations, imports, templates, git, invites, notification settings
- agents: runs, traces, analytics (team and workspace), run queue, in-flight runs, initiators (project, team, workspace); model prices (used, catalog, set, delete); integrations (options, create, check, update, delete); agent tools (add, remove); skill references; threads (list, messages, favorite, update, delete); AI agent options.
- import-export and imports: create import, list, get job, pause, resume, cancel, previews, connection tests, export; import confirm, cancel, get. The import token is a write-only input; no response may echo it.
- project templates: get, preview, import preview, publish, unpublish.
- git: connections (list, create, delete), project git settings (get, update), repositories, mapping, issue import. Secret minting stays excluded.
- invites: team invites create and list, candidates, email again, renew, revoke; my invites.
- notification preferences (account and project) and team notification settings (response stays redacted).
- Commit `feat(api): agent, import, git and invite tools for MCP`.

### Wave 4: Instance admin tools (opt-in)
- Add an instance setting `mcpAdminTools` (default off) to the existing god settings store, with a toggle on the god settings page (14 locales).
- Tag the god reads and actions (users list, deactivate, reactivate, verify email, delete; projects; teams; roles; settings reads that return no secrets) with `mcpTool`. `mcp/server.ts` lists them, and `dispatch` runs them, only when the setting is on and the caller is god; otherwise they are absent from `tools/list` and a call returns the standard unknown-tool error.
- Tests: off → not listed and refused; on + god → listed and works; on + non-god → not listed.
- Commit `feat: opt-in instance admin tools for MCP`.

### Wave 5: Docs, gate, review
- `docs/` MCP page: what an agent can and cannot do, the admin opt-in, and the excluded list above. Full gate; whole-branch review; security audit (authorization of every new tool, secret leakage in responses, god opt-in bypass); fix wave.
