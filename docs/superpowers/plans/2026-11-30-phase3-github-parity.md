# Phase 3: GitHub automations and two-way Issues sync — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. One implementer at a time; `git add` by path.

**Goal:** Give the GitHub integration of It's a Plan the behaviour our Plane fork had (milestone "P3 · GitHub integration"): links, a development panel, automations, and two-way GitHub Issues sync.

- **Links:** a PR links from any key in its title, body or branch; commits link from their message.
- **Panel:** shows review state, failing checks and commits, and has a "copy branch name" button.
- **Automations:** draft, ready, review requested and merged each move an issue to a column set per project.
- **Flags:** "checks failing" and "changes requested" show on the panel and on board cards.
- **Two-way sync:** title, body, open/closed, labels, assignees and comments sync both ways. A new issue creates a GitHub issue when exactly one repository syncs.

Auth stays the per-team or per-project token that It's a Plan uses today. A GitHub App was considered and rejected for now: the token covers our three-person team, and the App needs an install flow and token refresh.

**Architecture:** This phase extends the core git module, the same way phases 1 and 2 extended the core:
- api: `apps/api/src/modules/git`;
- web: `apps/web/src/features/issue/components/detail/IssueDevelopment*`, the git settings, the board card;
- migrations: `packages/db`.

The git module has no extension hooks, so an edition plugin cannot change its webhook handling. Keep each change inside the existing files and patterns: `providers.ts` parsing, `handler.ts` events, `magic-words.ts`, `issue-sync.ts`, `connections-provider.ts` API calls.

**Spec:**
- Gap analysis (summarised in the task list below).
- Reference behaviour, read-only: `/Users/ujjwalsittu/development/plane`, in `apps/api/plane/utils/github_automation.py`, `github_issue_sync.py`, `github_integration.py`, and `apps/web/components/issues/issue-detail-widgets/github/`. Never copy Plane code; it is a different stack.
- Existing docs: grep `docs/` for "pull request", "magic", "issue sync".

## Rules
- Every new behaviour works for GitHub. GitLab, Gitea, Forgejo and Bitbucket keep working as they do today. A new behaviour applies to them only where their webhook has the same data; otherwise skip it and say so in the docs.
- **Echo suppression for outbound sync:**
  - Inbound webhooks whose `sender.login` is the connection token's own user are ignored. Store the token's login on the connection when it is created or checked.
  - Outbound pushes skip changes made by the inbound handler.
  - A hash of the synced fields skips pushes that change nothing.
- **Conflicts:** last write wins. Every inbound change is written to issue activity as made by GitHub.
- New routes and settings are MCP tools when they are user actions (settings, user mapping). Inbound webhooks are not.
- Tests are integration tests that stub GitHub's HTTP API the way the existing git tests do. Read `apps/api/src/modules/git/__tests__` first.
- Each task updates `docs/` where its behaviour is described.

---

### Task 3.1: Linking and panel basics
- A bare issue key in a PR title or body links the PR, with no magic word needed. Only keys in the title, the branch or after a closing word take part in automations; other keys only link.
- Commit links:
  - handle the GitHub `push` event;
  - add a `commit` link kind with sha, message, author and url;
  - link commits whose message names a key;
  - show them in the panel.
- Copy branch name: a button in the development panel copies `<key>-<n>-<slug>` in lower case.
- Panel: show the PR author and the base branch.
- Commit `feat(api): link GitHub commits and bare keys in pull requests` (and a web commit if needed).

### Task 3.2: Automations
- New project git settings:
  - `onDraftColumnId`;
  - `onReviewRequestedColumnId`;
  - `closeKeywords` (on by default).
- `onOpenColumnId` and `onMergeColumnId` stay.
- Events:
  - `opened` and `reopened` move to the draft or open column, depending on `draft`;
  - `converted_to_draft` moves to the draft column;
  - `ready_for_review` moves to the open column;
  - `review_requested` moves to the review column;
  - a merge into the default branch moves to the merge column. This already exists; keep it.
- Moves only go forward along the column order of state types. An issue in a completed or canceled column never moves back.
- The settings card shows the new columns.
- Commit `feat: draft and review-requested GitHub automations`.

### Task 3.3: Review and checks flags
- Handle `pull_request_review`: store `reviewState` on the PR link (approved, changes_requested, commented, dismissed).
- Handle the `check_suite` and `status` events next to `check_run`. When the PR's head SHA changes, reset the stored check state.
- Flags:
  - The panel header shows "checks failing" and "changes requested" when any open or draft PR of the issue has them.
  - Board cards show a small icon for each flag, next to the blocked tint and the waiting marker from phase 2.5.
  - The issue list API returns both flags so cards need no extra request.
- Commit `feat: review and failing-check flags on issues`.

### Task 3.4: PR backfill
- When a repository is connected, or by a "Link existing pull requests" action, fetch its open PRs (at most 300, paged) and link those that name a key.
- MCP tool `backfill_git_repository_pull_requests`.
- Commit `feat(api): link existing pull requests of a connected repository`.

### Task 3.5: Two-way issue sync: fields and assignees
- A user-mapping table `git_user_mapping` (connection id, provider login, user id), with:
  - a settings UI to map GitHub logins to members;
  - an auto-suggestion when a member's email matches the GitHub user's public email.
  - MCP tools to list and set mappings.
- Inbound: add assignees through the mapping. Unmapped logins are ignored.
- Outbound in `two_way` mode, when a synced issue changes:
  - push title, body (Markdown), open/closed, labels by name (create missing labels in GitHub) and assignees;
  - use the existing provider calls;
  - apply echo suppression and the field hash.
- Commit `feat: two-way GitHub issue sync of fields and assignees`.

### Task 3.6: Two-way comment sync
- A comment-link table `git_comment_link` (issue comment id, provider comment id, link id).
- Inbound comments:
  - create, which exists; add edit and delete;
  - the author is the mapped member, else the comment shows the GitHub login.
- Outbound in `two_way` mode with comment sync on:
  - push create, edit and delete;
  - prefix the GitHub comment with the author's name, because the token posts as one user;
  - apply echo suppression.
- Commit `feat: two-way GitHub comment sync`.

### Task 3.7: New issues create GitHub issues
- In a project where exactly one connected repository has `two_way` sync, a new issue creates a GitHub issue and a link.
- A per-repository setting turns this off.
- Not for issues created by the inbound handler.
- Commit `feat: create GitHub issues for new issues`.

### Task 3.8: Docs, gate, review
- Docs:
  - update the git docs in `docs/` (automations, flags, sync, user mapping, limits);
  - correct `docs/migration/from-plane-assessment.md` line 36;
  - update the `docs/mcp.md` appendix.
- Full gate, whole-branch review, security audit, fix wave.
