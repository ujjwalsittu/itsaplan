# MCP server

The instance serves an MCP server at `<API_URL>/mcp`. An MCP client, such as Claude, ChatGPT,
Cursor or a coding agent, uses it to read and change the planner as a person or an agent. A tool
call runs the same API route as the web app, with the same permissions, validation and errors.

## Connect

The endpoint takes `POST` requests (Streamable HTTP, stateless). `GET` and `DELETE` answer 405.

Send one of these credentials:

| Credential            | Header                                                     |
| --------------------- | ---------------------------------------------------------- |
| Personal API key      | `Authorization: Bearer <key>` or `x-api-key: <key>`        |
| External agent's key  | `Authorization: Bearer <key>` or `x-api-key: <key>`        |
| MCP OAuth token       | `Authorization: Bearer <token>`, issued to the client      |

- A personal API key acts as you. Create it in the web app under API keys.
- An external agent's key acts as the agent. It is shown once, when the agent is created or its
  key is regenerated. See [Coding agent setup](runner.md).
- MCP OAuth lets a client sign in without a key. The client registers itself, you sign in and
  approve it once, and it gets a token that acts as you. OAuth is served when `API_URL` uses
  HTTPS, or a loopback host (`localhost`, `127.0.0.1`, `[::1]`). On any other plain-HTTP
  instance, MCP accepts API keys only. Disconnect a client on your account's Security page.

A deactivated account is refused with every credential.

### Teams

A person in one team open to MCP acts in that team. An agent's key acts in the agent's team. A
person in several teams passes `teamId` to the team tools: call `list_teams` first. A project key
is unique within its team. Use the `ref` field from `list_projects` (`<team>.KEY`) when two teams
share a key.

### Catalog mode

`/mcp` lists every tool, and their definitions cost a client about 150,000 tokens. With
`/mcp?tools=catalog`, the list holds the most used tools, `discover` and three execute tools
(`execute_read`, `execute_write`, `execute_destructive`). `discover` finds any other tool, and
the execute tool of its tier runs it. Any other value of `tools` answers 400. See
[A shorter tool list](runner.md#a-shorter-tool-list). The result format is in
[MCP tool results](mcp-results.md).

## What an agent can do

An agent can do through MCP what its account can do in the web app, with the exceptions below.
Each area with representative tools (the full list is in the [appendix](#appendix-tool-list)):

- **Account:** `get_current_user`, `list_notifications`, `snooze_notification`,
  `update_notification_preferences`.
- **Teams and workspaces:** `list_teams`, `create_team`, `update_team_member`, `leave_team`,
  `list_workspaces`, `add_workspace_admin`, `update_workspace_slack_settings`.
- **Projects:** `create_project`, `copy_project`, `archive_project`, `restore_project`,
  `update_project_settings`, `update_project_auto_archive`, `update_team_project_defaults`.
- **Members, roles and invites:** `add_member`, `set_member_role`, `create_role`,
  `create_invite`, `create_team_invite`, `renew_invite`, `accept_invite`.
- **Issues:** `create_issue`, `update_issue`, `move_issue`, `search_issues`, `add_comment`,
  `bulk_update_issues`, `bulk_archive_issues`, `apply_quick_action`, `create_checklist`,
  `create_worklog`, `watch_issue`, `get_issue_timeline`.
- **Project structure:** `create_column`, `create_label`, `create_custom_field`,
  `create_issue_type`, `create_issue_template`, `create_action`.
- **Planning:** `create_cycle`, `finish_cycle`, `create_milestone`, `create_module`,
  `create_initiative`, `get_project_burnup`, `get_project_pulse`.
- **Views and dashboards:** `create_view`, `favorite_view`, `create_dashboard`, `create_chart`.
- **Docs and note boards:** `create_document`, `update_document`, `list_document_revisions`,
  `add_document_comment`, `create_note_board`.
- **Supervision:** `get_brief`, `list_blocked_issues`, `ask_decision`, `answer_decision`,
  `create_project_update`.
- **Sharing:** `share_issue`, `share_document`, `share_view`, `list_project_shares`,
  `revoke_project_shares`.
- **Agents:** `create_ai_agent`, `set_ai_agent_projects`, `run_ai_agent`, `get_agent_run`,
  `list_ai_agent_traces`, `create_agent_schedule`, `create_agent_skill`,
  `create_configured_tool`, `create_integration_credential`, `list_used_model_prices`.
- **Git:** `create_git_connection`, `connect_git_repositories`, `update_project_git_settings`,
  `import_git_repository_issues`, `backfill_git_repository_pull_requests`,
  `set_git_user_mapping`, `link_issue_pull_request`.
- **Imports and templates:** `create_import_job`, `preview_linear_import`, `export_project`,
  `publish_project_template`, `import_project_template`.
- **Webhooks:** `create_webhook`, `list_webhook_deliveries`, `rotate_webhook_secret`.
- **Attachments:** `add_attachment`, `view_attachment`, `view_issue_images`.

## Limits

- **MCP switches.** A team owner or manager turns MCP on for the team, and for each of its
  projects, on the project's MCP Server page. A new project starts from the instance default for
  new projects (god mode). A tool call on
  a project closed to MCP is refused. A team tool (agents, skills, configured tools, roles,
  credentials) is refused while the team switch is off. A list across the projects of a team or
  a workspace leaves out the projects closed to MCP, and so do `search_projects`, the
  notification tools and the chat thread lists. `update_notification_preferences` with
  `resetProjects` clears only the projects open to MCP. `update_workspace`,
  `update_workspace_slack_settings`, `add_workspace_admin` and `remove_workspace_admin` are
  refused while a team of the workspace has MCP off. The switches are not tools.
- **Agent keys.** An external agent's key acts in the agent's team only, and reaches only the
  projects the agent is attached to, on the project's default role.
- **Permissions.** Every tool checks the same role permission as its route. A tool description
  names the permission when it is not obvious.
- **Rate limit.** Each API key has a limit per minute, 1200 by default, set in god mode under
  General → API keys. Each JSON-RPC message in a request counts once, a batch included. A key
  over the limit gets 429 with a `Retry-After` header. Each api replica counts on its own.
- **Secrets are write-only.** Tools accept credentials and tokens as input and never return them:
  integration credentials, the workspace Slack settings, team notification settings and import
  tokens come back redacted, with only whether each one is set. `get_project_git_settings`
  returns the webhook secret as an empty string. The web app shows it. A new SMTP host in
  `update_team_notification_settings` must come with the SMTP password, so a stored password is
  never sent to a host it was not entered for.
- **New secrets are returned once.** A tool that issues a new secret returns it in its own result:
  `create_ai_agent` and `regenerate_ai_agent_key` (an external agent's key),
  `rotate_ai_agent_invocation_secret` and `rotate_webhook_secret`.
  `get_ai_agent_invocation_secret` reads the endpoint signing key of an external agent, for
  `ai_agents` edit.
- **Link tokens.** `share_issue`, `share_document` and `share_view` return the public link token.
  Anyone who holds the token can open what it shares. `create_invite` and `create_team_invite`
  return the invite token, which accepts the invite.

## Instance admin tools

The god mode tools (`list_instance_users`, `deactivate_instance_user`, `list_instance_teams`,
`create_system_role` and others) are off by default.

- Turn them on in god mode, General → MCP, "Admin tools for MCP". The switch is not a tool,
  and `PUT /god/mcp-settings` accepts only a browser session: an API key or an OAuth token gets
  403.
- They are offered only to the instance owner (god), signed in in person with a personal key or
  OAuth. An agent's key and an internal agent never get them.
- While they are off, or for any other caller, they are not listed, `discover` does not find
  them, and a call answers as for an unknown tool.
- They read settings without secrets. Email, OIDC, Google and storage credentials stay out of MCP.

## Not available over MCP

- `PATCH /teams/:teamId/mcp`: it governs MCP access itself.
- Adding, changing and removing an AI budget (`POST /workspaces/:workspaceId/ai-budgets`,
  `PATCH /ai-budgets/:budgetId`, `DELETE /ai-budgets/:budgetId`): an agent must not lift its own
  spending limit. These routes also refuse an API key with 403.
- Setting and removing a model price (`PUT /workspaces/:workspaceId/model-prices`,
  `DELETE /workspaces/:workspaceId/model-prices/:priceId`): prices decide the spend an AI budget
  counts, so an agent must not change them.
- Sign-in, sessions, connected apps, user preferences and avatar upload (`/api/auth/*`,
  `.well-known/*`): account security and personal settings, and better-auth refuses API keys
  there on purpose.
- Push, Slack and Telegram account linking: bound to a browser or a chat account.
- Minting or reading SCIM tokens, the git webhook secret, the god email, OIDC, Google and storage
  credentials, and template-publisher codes: secrets stay in the web app.
- SCIM `/Users` and `/Groups`: an identity-provider protocol, not a user API.
- Inbound webhooks: called by the forges and services that send events.
- Runner protocol (`claim`, `heartbeat`, `events`, `result`, `agent-chats`): used by the runner,
  not by a client.
- SSE streams, document collaboration steps, `/sync/rev` and the board read model: realtime
  plumbing of the web app.
- Raw file streaming and multipart uploads: the attachment and asset tools cover files.
- Public share pages: read without an account through the link.
- Hotkeys, what's new, API docs, version and `GET /link-previews`: used only by the web app's
  interface.

## Appendix: tool list

The tools by API module, with the route each one runs. The `god` tools are the instance admin
tools above.

### actions

| Tool | Route |
| --- | --- |
| `delete_action` | `DELETE /actions/:actionId` |
| `update_action` | `PATCH /actions/:actionId` |
| `list_actions` | `GET /projects/:projectKey/actions` |
| `create_action` | `POST /projects/:projectKey/actions` |
| `list_quick_actions` | `GET /projects/:projectKey/actions/quick` |
| `reorder_actions` | `PUT /projects/:projectKey/actions/reorder` |

### agents

| Tool | Route |
| --- | --- |
| `get_agent_run` | `GET /agent-runs/:runId` |
| `cancel_agent_run` | `POST /agent-runs/:runId/cancel` |
| `get_agent_run_transcript` | `GET /agent-runs/:runId/trace` |
| `list_agent_run_queue` | `GET /agent-runs/queue` |
| `get_project_agent_runs_in_flight` | `GET /projects/:projectKey/agent-runs/in-flight` |
| `list_project_agent_run_initiators` | `GET /projects/:projectKey/agent-runs/initiators/options` |
| `list_project_agent_run_queue` | `GET /projects/:projectKey/agent-runs/queue` |
| `list_agent_schedules` | `GET /projects/:projectKey/agent-schedules` |
| `create_agent_schedule` | `POST /projects/:projectKey/agent-schedules` |
| `delete_agent_schedule` | `DELETE /projects/:projectKey/agent-schedules/:scheduleId` |
| `update_agent_schedule` | `PATCH /projects/:projectKey/agent-schedules/:scheduleId` |
| `run_agent_schedule` | `POST /projects/:projectKey/agent-schedules/:scheduleId/run` |
| `list_agent_schedule_runs` | `GET /projects/:projectKey/agent-schedules/:scheduleId/runs` |
| `cancel_agent_schedule_run` | `POST /projects/:projectKey/agent-schedules/:scheduleId/runs/:runId/cancel` |
| `cancel_agent_schedule_runs` | `POST /projects/:projectKey/agent-schedules/:scheduleId/runs/cancel` |
| `run_ai_agent` | `POST /projects/:projectKey/ai-agents/:agentId/run` |
| `list_ai_agent_chat_threads` | `GET /projects/:projectKey/ai-agents/:agentId/threads` |
| `delete_chat_thread` | `DELETE /projects/:projectKey/ai-agents/:agentId/threads/:threadId` |
| `rename_chat_thread` | `PATCH /projects/:projectKey/ai-agents/:agentId/threads/:threadId` |
| `unfavorite_chat_thread` | `DELETE /projects/:projectKey/ai-agents/:agentId/threads/:threadId/favorite` |
| `favorite_chat_thread` | `PUT /projects/:projectKey/ai-agents/:agentId/threads/:threadId/favorite` |
| `list_chat_thread_messages` | `GET /projects/:projectKey/ai-agents/:agentId/threads/:threadId/messages` |
| `list_project_agents` | `GET /projects/:projectKey/ai-agents/options` |
| `list_chat_threads` | `GET /projects/:projectKey/ai-agents/threads` |
| `get_team_agent_analytics` | `GET /teams/:teamId/agent-analytics` |
| `get_team_agent_analytics_extras` | `GET /teams/:teamId/agent-analytics/extras` |
| `get_team_agent_runs_in_flight` | `GET /teams/:teamId/agent-runs/in-flight` |
| `list_team_agent_run_initiators` | `GET /teams/:teamId/agent-runs/initiators/options` |
| `list_team_agent_run_projects` | `GET /teams/:teamId/agent-runs/projects/options` |
| `list_team_agent_run_queue` | `GET /teams/:teamId/agent-runs/queue` |
| `list_agent_skills` | `GET /teams/:teamId/agent-skills` |
| `create_agent_skill` | `POST /teams/:teamId/agent-skills` |
| `delete_agent_skill` | `DELETE /teams/:teamId/agent-skills/:skillId` |
| `get_agent_skill` | `GET /teams/:teamId/agent-skills/:skillId` |
| `update_agent_skill` | `PATCH /teams/:teamId/agent-skills/:skillId` |
| `get_agent_skill_markdown` | `GET /teams/:teamId/agent-skills/:skillId/markdown` |
| `delete_agent_skill_reference` | `DELETE /teams/:teamId/agent-skills/:skillId/references` |
| `get_agent_skill_reference` | `GET /teams/:teamId/agent-skills/:skillId/references/content` |
| `update_agent_skill_reference` | `PATCH /teams/:teamId/agent-skills/:skillId/references/content` |
| `discover_github_skills` | `POST /teams/:teamId/agent-skills/github/discover` |
| `list_agent_skill_options` | `GET /teams/:teamId/agent-skills/options` |
| `list_configured_tools` | `GET /teams/:teamId/agent-tools` |
| `create_configured_tool` | `POST /teams/:teamId/agent-tools` |
| `delete_configured_tool` | `DELETE /teams/:teamId/agent-tools/:agentToolId` |
| `list_configured_tool_options` | `GET /teams/:teamId/agent-tools/options` |
| `list_ai_agents` | `GET /teams/:teamId/ai-agents` |
| `create_ai_agent` | `POST /teams/:teamId/ai-agents` |
| `delete_ai_agent` | `DELETE /teams/:teamId/ai-agents/:agentId` |
| `get_ai_agent` | `GET /teams/:teamId/ai-agents/:agentId` |
| `update_ai_agent` | `PATCH /teams/:teamId/ai-agents/:agentId` |
| `get_ai_agent_invocation_secret` | `GET /teams/:teamId/ai-agents/:agentId/invocation-secret` |
| `rotate_ai_agent_invocation_secret` | `POST /teams/:teamId/ai-agents/:agentId/invocation-secret` |
| `test_ai_agent_invocation` | `POST /teams/:teamId/ai-agents/:agentId/invocation-test` |
| `set_ai_agent_projects` | `PUT /teams/:teamId/ai-agents/:agentId/projects` |
| `regenerate_ai_agent_key` | `POST /teams/:teamId/ai-agents/:agentId/regenerate-key` |
| `list_ai_agent_runs` | `GET /teams/:teamId/ai-agents/:agentId/runs` |
| `list_ai_agent_skills` | `GET /teams/:teamId/ai-agents/:agentId/skills` |
| `set_ai_agent_skills` | `PUT /teams/:teamId/ai-agents/:agentId/skills` |
| `list_ai_agent_configured_tools` | `GET /teams/:teamId/ai-agents/:agentId/tool-configs` |
| `set_ai_agent_configured_tools` | `PUT /teams/:teamId/ai-agents/:agentId/tool-configs` |
| `list_ai_agent_traces` | `GET /teams/:teamId/ai-agents/:agentId/traces` |
| `get_ai_agent_trace` | `GET /teams/:teamId/ai-agents/:agentId/traces/:traceId` |
| `list_ai_agent_tools` | `GET /teams/:teamId/ai-agents/tools` |
| `list_team_ai_budgets` | `GET /teams/:teamId/ai-budgets` |
| `list_integration_credentials` | `GET /teams/:teamId/integrations` |
| `create_integration_credential` | `POST /teams/:teamId/integrations` |
| `delete_integration_credential` | `DELETE /teams/:teamId/integrations/:credentialId` |
| `update_integration_credential` | `PATCH /teams/:teamId/integrations/:credentialId` |
| `check_integration_credential_change` | `POST /teams/:teamId/integrations/:credentialId/check` |
| `list_integrations` | `GET /teams/:teamId/integrations/catalog` |
| `check_integration_credential` | `POST /teams/:teamId/integrations/check` |
| `list_provider_models` | `GET /teams/:teamId/integrations/models/:provider` |
| `list_integration_options` | `GET /teams/:teamId/integrations/options` |
| `get_workspace_agent_analytics` | `GET /workspaces/:workspaceId/agent-analytics` |
| `get_workspace_agent_analytics_extras` | `GET /workspaces/:workspaceId/agent-analytics/extras` |
| `get_workspace_agent_runs_in_flight` | `GET /workspaces/:workspaceId/agent-runs/in-flight` |
| `list_workspace_agent_run_initiators` | `GET /workspaces/:workspaceId/agent-runs/initiators/options` |
| `list_workspace_agent_run_projects` | `GET /workspaces/:workspaceId/agent-runs/projects/options` |
| `list_workspace_agent_run_queue` | `GET /workspaces/:workspaceId/agent-runs/queue` |
| `get_workspace_ai_budgets` | `GET /workspaces/:workspaceId/ai-budgets` |
| `list_model_price_catalog` | `GET /workspaces/:workspaceId/model-prices/catalog` |
| `list_used_model_prices` | `GET /workspaces/:workspaceId/model-prices/used` |

### analytics

| Tool | Route |
| --- | --- |
| `get_project_activity` | `GET /projects/:projectKey/analytics/activity` |
| `get_agent_run_stats` | `GET /projects/:projectKey/analytics/agent-run-stats` |
| `list_agent_runs` | `GET /projects/:projectKey/analytics/agent-runs` |
| `get_agent_workload` | `GET /projects/:projectKey/analytics/agent-workload` |
| `get_project_breakdown` | `GET /projects/:projectKey/analytics/breakdown` |
| `get_project_burnup` | `GET /projects/:projectKey/analytics/burnup` |
| `get_project_pulse` | `GET /projects/:projectKey/analytics/pulse` |
| `get_project_stats` | `GET /projects/:projectKey/analytics/stats` |
| `get_project_throughput` | `GET /projects/:projectKey/analytics/throughput` |
| `get_webhook_stats` | `GET /projects/:projectKey/analytics/webhook-stats` |

### attachments

| Tool | Route |
| --- | --- |
| `delete_attachment` | `DELETE /attachments/:publicId` |
| `view_attachment` | `GET /attachments/view` |
| `list_attachments` | `GET /issues/:issueId/attachments` |
| `add_attachment` | `POST /issues/:issueId/attachments/import` |
| `view_issue_images` | `GET /issues/:issueId/images` |

### charts

| Tool | Route |
| --- | --- |
| `create_chart` | `POST /projects/:projectKey/charts` |

### chat-attachments

| Tool | Route |
| --- | --- |
| `read_chat_attachment` | `GET /chat-attachments/:publicId` |
| `upload_chat_attachment` | `POST /projects/:projectKey/chat-attachments` |

### columns

| Tool | Route |
| --- | --- |
| `create_column` | `POST /projects/:projectKey/columns` |
| `delete_column` | `DELETE /projects/:projectKey/columns/:columnId` |
| `update_column` | `PATCH /projects/:projectKey/columns/:columnId` |
| `reorder_columns` | `PUT /projects/:projectKey/columns/reorder` |

### current-user

| Tool | Route |
| --- | --- |
| `get_current_user` | `GET /me` |

### custom-fields

| Tool | Route |
| --- | --- |
| `list_custom_fields` | `GET /projects/:projectKey/custom-fields` |
| `create_custom_field` | `POST /projects/:projectKey/custom-fields` |
| `delete_custom_field` | `DELETE /projects/:projectKey/custom-fields/:fieldId` |
| `update_custom_field` | `PATCH /projects/:projectKey/custom-fields/:fieldId` |

### cycles

| Tool | Route |
| --- | --- |
| `list_cycles_all_projects` | `GET /cycles` |
| `delete_cycle` | `DELETE /cycles/:cycleId` |
| `get_cycle` | `GET /cycles/:cycleId` |
| `update_cycle` | `PATCH /cycles/:cycleId` |
| `finish_cycle` | `POST /cycles/:cycleId/finish` |
| `start_next_cycle` | `POST /cycles/:cycleId/start-next` |
| `transfer_cycle_issues` | `POST /cycles/:cycleId/transfer` |
| `list_cycles` | `GET /projects/:projectKey/cycles` |
| `create_cycle` | `POST /projects/:projectKey/cycles` |
| `list_completed_cycles` | `GET /projects/:projectKey/cycles/completed` |
| `list_cycle_options` | `GET /projects/:projectKey/cycles/options` |

### dashboards

| Tool | Route |
| --- | --- |
| `delete_dashboard` | `DELETE /dashboards/:dashboardId` |
| `update_dashboard` | `PATCH /dashboards/:dashboardId` |
| `list_dashboards` | `GET /projects/:projectKey/dashboards` |
| `create_dashboard` | `POST /projects/:projectKey/dashboards` |
| `reorder_dashboards` | `PUT /projects/:projectKey/dashboards/reorder` |

### documents

| Tool | Route |
| --- | --- |
| `list_documents` | `GET /projects/:projectKey/documents` |
| `create_document` | `POST /projects/:projectKey/documents` |
| `delete_document` | `DELETE /projects/:projectKey/documents/:documentId` |
| `get_document` | `GET /projects/:projectKey/documents/:documentId` |
| `update_document` | `PATCH /projects/:projectKey/documents/:documentId` |
| `set_document_access` | `POST /projects/:projectKey/documents/:documentId/access` |
| `archive_document` | `POST /projects/:projectKey/documents/:documentId/archive` |
| `list_document_assets` | `GET /projects/:projectKey/documents/:documentId/assets` |
| `delete_document_asset` | `DELETE /projects/:projectKey/documents/:documentId/assets/:publicId` |
| `view_document_asset` | `GET /projects/:projectKey/documents/:documentId/assets/:publicId/view` |
| `add_document_asset_from_chat` | `POST /projects/:projectKey/documents/:documentId/assets/from-chat` |
| `add_document_asset` | `POST /projects/:projectKey/documents/:documentId/assets/import` |
| `list_document_comments` | `GET /projects/:projectKey/documents/:documentId/comments` |
| `add_document_comment` | `POST /projects/:projectKey/documents/:documentId/comments` |
| `update_document_comment` | `PATCH /projects/:projectKey/documents/:documentId/comments/:commentId` |
| `duplicate_document` | `POST /projects/:projectKey/documents/:documentId/duplicate` |
| `export_document` | `GET /projects/:projectKey/documents/:documentId/export` |
| `list_document_initiatives` | `GET /projects/:projectKey/documents/:documentId/initiatives` |
| `link_document_initiative` | `POST /projects/:projectKey/documents/:documentId/initiatives` |
| `unlink_document_initiative` | `DELETE /projects/:projectKey/documents/:documentId/initiatives/:initiativeId` |
| `list_document_issues` | `GET /projects/:projectKey/documents/:documentId/issues` |
| `link_document_issue` | `POST /projects/:projectKey/documents/:documentId/issues` |
| `unlink_document_issue` | `DELETE /projects/:projectKey/documents/:documentId/issues/:issueId` |
| `lock_document` | `POST /projects/:projectKey/documents/:documentId/lock` |
| `transfer_document_ownership` | `POST /projects/:projectKey/documents/:documentId/ownership` |
| `set_document_pin` | `PATCH /projects/:projectKey/documents/:documentId/pin` |
| `set_document_preference` | `PATCH /projects/:projectKey/documents/:documentId/preferences` |
| `restore_document` | `POST /projects/:projectKey/documents/:documentId/restore` |
| `list_document_revisions` | `GET /projects/:projectKey/documents/:documentId/revisions` |
| `get_document_revision` | `GET /projects/:projectKey/documents/:documentId/revisions/:revisionId` |
| `restore_document_revision` | `POST /projects/:projectKey/documents/:documentId/revisions/:revisionId/restore` |
| `unlock_document` | `POST /projects/:projectKey/documents/:documentId/unlock` |
| `list_document_access_candidates` | `GET /projects/:projectKey/documents/access-candidates` |
| `list_initiative_documents` | `GET /projects/:projectKey/documents/for-initiative/:initiativeId` |
| `list_issue_documents` | `GET /projects/:projectKey/documents/for-issue/:issueId` |
| `list_document_threads_for_you` | `GET /projects/:projectKey/documents/for-you` |

### git

| Tool | Route |
| --- | --- |
| `list_project_repositories` | `GET /projects/:projectKey/repositories` |
| `get_project_git_settings` | `GET /projects/:projectKey/settings/git` |
| `update_project_git_settings` | `PATCH /projects/:projectKey/settings/git` |
| `list_project_git_connections` | `GET /projects/:projectKey/settings/git/connections` |
| `list_git_connection_repositories` | `GET /projects/:projectKey/settings/git/connections/:connectionId/repositories` |
| `connect_git_repositories` | `POST /projects/:projectKey/settings/git/connections/:connectionId/repositories` |
| `disconnect_git_repository` | `DELETE /projects/:projectKey/settings/git/connections/:connectionId/repositories/:repositoryId` |
| `update_git_repository` | `PATCH /projects/:projectKey/settings/git/repositories/:repositoryId` |
| `import_git_repository_issues` | `POST /projects/:projectKey/settings/git/repositories/:repositoryId/issues/import` |
| `backfill_git_repository_pull_requests` | `POST /projects/:projectKey/settings/git/repositories/:repositoryId/pull-requests/backfill` |
| `get_git_repository_mapping` | `GET /projects/:projectKey/settings/git/repositories/:repositoryId/mapping` |
| `list_git_connections` | `GET /teams/:teamId/settings/git/connections` |
| `create_git_connection` | `POST /teams/:teamId/settings/git/connections` |
| `delete_git_connection` | `DELETE /teams/:teamId/settings/git/connections/:connectionId` |
| `list_git_user_mappings` | `GET /teams/:teamId/settings/git/connections/:connectionId/user-mappings` |
| `set_git_user_mapping` | `PUT /teams/:teamId/settings/git/connections/:connectionId/user-mappings` |
| `delete_git_user_mapping` | `DELETE /teams/:teamId/settings/git/connections/:connectionId/user-mappings/:providerLogin` |
| `suggest_git_user_mappings` | `GET /teams/:teamId/settings/git/connections/:connectionId/user-mappings/suggestions` |

### god

| Tool | Route |
| --- | --- |
| `get_instance_agent_settings` | `GET /god/agent-settings` |
| `get_instance_api_key_settings` | `GET /god/api-key-settings` |
| `get_instance_auth_settings` | `GET /god/auth-settings` |
| `get_instance_job_settings` | `GET /god/job-settings` |
| `get_instance_project_defaults` | `GET /god/project-defaults` |
| `list_instance_projects` | `GET /god/projects` |
| `get_instance_project` | `GET /god/projects/:projectId` |
| `list_system_roles` | `GET /god/roles` |
| `create_system_role` | `POST /god/roles` |
| `delete_system_role` | `DELETE /god/roles/:roleId` |
| `update_system_role` | `PATCH /god/roles/:roleId` |
| `get_instance_sharing_settings` | `GET /god/sharing-settings` |
| `get_instance_storage_settings` | `GET /god/storage-settings` |
| `list_instance_teams` | `GET /god/teams` |
| `get_instance_team` | `GET /god/teams/:teamId` |
| `list_instance_team_members` | `GET /god/teams/:teamId/members` |
| `list_instance_team_projects` | `GET /god/teams/:teamId/projects` |
| `list_instance_users` | `GET /god/users` |
| `delete_instance_user` | `DELETE /god/users/:userId` |
| `get_instance_user` | `GET /god/users/:userId` |
| `deactivate_instance_user` | `POST /god/users/:userId/deactivate` |
| `reactivate_instance_user` | `POST /god/users/:userId/reactivate` |
| `verify_instance_user_email` | `POST /god/users/:userId/verify-email` |

### import-export

| Tool | Route |
| --- | --- |
| `get_import_job` | `GET /import-jobs/:id` |
| `cancel_import_job` | `POST /import-jobs/:id/cancel` |
| `pause_import_job` | `POST /import-jobs/:id/pause` |
| `resume_import_job` | `POST /import-jobs/:id/resume` |
| `list_import_jobs` | `GET /projects/:projectKey/import-jobs` |
| `create_import_job` | `POST /projects/:projectKey/import-jobs` |
| `export_project` | `GET /projects/:projectKey/import-jobs/export` |
| `preview_linear_import` | `POST /projects/:projectKey/import-jobs/linear-preview` |
| `test_linear_connection` | `POST /projects/:projectKey/import-jobs/linear-test-connection` |
| `preview_plane_import` | `POST /projects/:projectKey/import-jobs/plane-preview` |
| `test_plane_connection` | `POST /projects/:projectKey/import-jobs/test-connection` |
| `preview_trello_import` | `POST /projects/:projectKey/import-jobs/trello-preview` |
| `test_trello_connection` | `POST /projects/:projectKey/import-jobs/trello-test-connection` |

### imports

| Tool | Route |
| --- | --- |
| `get_issue_import` | `GET /imports/:importId` |
| `cancel_issue_import` | `POST /imports/:importId/cancel` |
| `confirm_issue_import` | `POST /imports/:importId/confirm` |

### initiatives

| Tool | Route |
| --- | --- |
| `delete_initiative_attachment` | `DELETE /initiative-attachments/:publicId` |
| `delete_initiative` | `DELETE /initiatives/:initiativeId` |
| `get_initiative` | `GET /initiatives/:initiativeId` |
| `update_initiative` | `PATCH /initiatives/:initiativeId` |
| `list_initiative_attachments` | `GET /initiatives/:initiativeId/attachments` |
| `unfavorite_initiative` | `DELETE /initiatives/:initiativeId/favorite` |
| `favorite_initiative` | `PUT /initiatives/:initiativeId/favorite` |
| `list_initiative_activity` | `GET /initiatives/:initiativeId/feed` |
| `view_initiative_images` | `GET /initiatives/:initiativeId/images` |
| `search_initiatives_all_projects` | `GET /initiatives/search` |
| `list_initiatives` | `GET /projects/:projectKey/initiatives` |
| `create_initiative` | `POST /projects/:projectKey/initiatives` |
| `count_initiatives` | `GET /projects/:projectKey/initiatives/counts` |
| `list_favorite_initiatives` | `GET /projects/:projectKey/initiatives/favorites` |
| `list_initiative_options` | `GET /projects/:projectKey/initiatives/options` |

### invites

| Tool | Route |
| --- | --- |
| `get_invite` | `GET /invites/:token` |
| `accept_invite` | `POST /invites/:token/accept` |
| `reject_invite` | `POST /invites/:token/reject` |
| `list_received_invites` | `GET /me/invites` |
| `list_invites` | `GET /projects/:projectKey/invites` |
| `create_invite` | `POST /projects/:projectKey/invites` |
| `delete_invite` | `DELETE /projects/:projectKey/invites/:inviteId` |
| `send_invite_email` | `POST /projects/:projectKey/invites/:inviteId/email` |
| `renew_invite` | `POST /projects/:projectKey/invites/:inviteId/renew` |
| `list_team_invites` | `GET /teams/:teamId/invites` |
| `create_team_invite` | `POST /teams/:teamId/invites` |
| `delete_team_invite` | `DELETE /teams/:teamId/invites/:inviteId` |
| `send_team_invite_email` | `POST /teams/:teamId/invites/:inviteId/email` |
| `renew_team_invite` | `POST /teams/:teamId/invites/:inviteId/renew` |
| `list_team_invite_candidates` | `GET /teams/:teamId/invites/candidates` |

### issue-templates

| Tool | Route |
| --- | --- |
| `list_issue_templates` | `GET /projects/:projectKey/issue-templates` |
| `create_issue_template` | `POST /projects/:projectKey/issue-templates` |
| `delete_issue_template` | `DELETE /projects/:projectKey/issue-templates/:templateId` |
| `update_issue_template` | `PATCH /projects/:projectKey/issue-templates/:templateId` |

### issue-types

| Tool | Route |
| --- | --- |
| `create_issue_type` | `POST /projects/:projectKey/issue-types` |
| `delete_issue_type` | `DELETE /projects/:projectKey/issue-types/:typeId` |
| `update_issue_type` | `PATCH /projects/:projectKey/issue-types/:typeId` |

### issues

| Tool | Route |
| --- | --- |
| `delete_checklist` | `DELETE /checklists/:checklistId` |
| `rename_checklist` | `PATCH /checklists/:checklistId` |
| `create_checklist_item` | `POST /checklists/:checklistId/items` |
| `create_checklist_items` | `POST /checklists/:checklistId/items/batch` |
| `reorder_checklist_items` | `PUT /checklists/:checklistId/items/reorder` |
| `delete_checklist_item` | `DELETE /checklists/items/:itemId` |
| `update_checklist_item` | `PATCH /checklists/items/:itemId` |
| `delete_comment` | `DELETE /comments/:commentId` |
| `update_comment` | `PATCH /comments/:commentId` |
| `add_comment_reaction` | `POST /comments/:commentId/reactions` |
| `remove_comment_reaction` | `DELETE /comments/:commentId/reactions/:emoji` |
| `list_issues_all_projects` | `GET /issues` |
| `delete_issue` | `DELETE /issues/:issueId` |
| `get_issue` | `GET /issues/:issueId` |
| `update_issue` | `PATCH /issues/:issueId` |
| `apply_quick_action` | `POST /issues/:issueId/actions/:actionId` |
| `list_issue_agent_runs` | `GET /issues/:issueId/agent-runs` |
| `get_issue_agent_run_trace` | `GET /issues/:issueId/agent-runs/:runId/trace` |
| `archive_issue` | `POST /issues/:issueId/archive` |
| `list_checklists` | `GET /issues/:issueId/checklists` |
| `create_checklist` | `POST /issues/:issueId/checklists` |
| `reorder_checklists` | `PUT /issues/:issueId/checklists/reorder` |
| `add_comment` | `POST /issues/:issueId/comments` |
| `list_issue_cycles` | `GET /issues/:issueId/cycles` |
| `link_issue_pull_request` | `POST /issues/:issueId/development` |
| `unlink_issue_development` | `DELETE /issues/:issueId/development/:linkId` |
| `create_issue_pull_request` | `POST /issues/:issueId/development/pull-requests` |
| `list_issue_repository_branches` | `GET /issues/:issueId/development/repositories/:repositoryId/branches` |
| `list_issue_linkable_pull_requests` | `GET /issues/:issueId/development/repositories/:repositoryId/pull-requests` |
| `list_issue_activity` | `GET /issues/:issueId/feed` |
| `count_issue_activity` | `GET /issues/:issueId/feed/counts` |
| `list_issue_activity_grouped` | `GET /issues/:issueId/feed/grouped` |
| `set_issue_field_value` | `PUT /issues/:issueId/fields/:fieldId` |
| `link_issues` | `POST /issues/:issueId/links` |
| `unlink_issues` | `DELETE /issues/:issueId/links/:linkId` |
| `move_issue` | `POST /issues/:issueId/move` |
| `restore_issue` | `POST /issues/:issueId/restore` |
| `get_issue_timeline` | `GET /issues/:issueId/timeline` |
| `list_issue_timeline_activity` | `GET /issues/:issueId/timeline/items` |
| `unwatch_issue` | `DELETE /issues/:issueId/watch` |
| `watch_issue` | `POST /issues/:issueId/watch` |
| `remove_issue_watcher` | `DELETE /issues/:issueId/watchers/:userId` |
| `add_issue_watcher` | `PUT /issues/:issueId/watchers/:userId` |
| `list_worklogs` | `GET /issues/:issueId/worklogs` |
| `create_worklog` | `POST /issues/:issueId/worklogs` |
| `search_issues_all_projects` | `GET /issues/search` |
| `list_epics` | `GET /projects/:projectKey/epics` |
| `list_issues` | `GET /projects/:projectKey/issues` |
| `create_issue` | `POST /projects/:projectKey/issues` |
| `get_issue_by_number` | `GET /projects/:projectKey/issues/:sequenceNumber` |
| `list_archived_issues` | `GET /projects/:projectKey/issues/archived` |
| `bulk_update_issues` | `PATCH /projects/:projectKey/issues/bulk` |
| `bulk_archive_issues` | `POST /projects/:projectKey/issues/bulk/archive` |
| `bulk_delete_issues` | `POST /projects/:projectKey/issues/bulk/delete` |
| `bulk_add_issue_labels` | `POST /projects/:projectKey/issues/bulk/labels` |
| `search_issues` | `GET /projects/:projectKey/issues/search` |
| `list_issue_subtree` | `GET /projects/:projectKey/issues/subtree` |
| `delete_worklog` | `DELETE /worklogs/:worklogId` |
| `update_worklog` | `PATCH /worklogs/:worklogId` |

### labels

| Tool | Route |
| --- | --- |
| `create_label_group` | `POST /projects/:projectKey/label-groups` |
| `delete_label_group` | `DELETE /projects/:projectKey/label-groups/:groupId` |
| `update_label_group` | `PATCH /projects/:projectKey/label-groups/:groupId` |
| `create_label` | `POST /projects/:projectKey/labels` |
| `delete_label` | `DELETE /projects/:projectKey/labels/:labelId` |
| `update_label` | `PATCH /projects/:projectKey/labels/:labelId` |

### members

| Tool | Route |
| --- | --- |
| `list_members` | `GET /projects/:projectKey/members` |
| `add_member` | `POST /projects/:projectKey/members` |
| `remove_member` | `DELETE /projects/:projectKey/members/:userId` |
| `set_member_role` | `PATCH /projects/:projectKey/members/:userId` |
| `set_member_description` | `PATCH /projects/:projectKey/members/:userId/description` |
| `list_member_candidates` | `GET /projects/:projectKey/members/candidates` |

### mentions

| Tool | Route |
| --- | --- |
| `list_document_mention_candidates` | `GET /projects/:projectKey/documents/:documentId/mention-candidates` |
| `list_mention_candidates` | `GET /projects/:projectKey/mention-candidates` |

### milestones

| Tool | Route |
| --- | --- |
| `list_milestones_all_projects` | `GET /milestones` |
| `delete_milestone` | `DELETE /milestones/:milestoneId` |
| `get_milestone` | `GET /milestones/:milestoneId` |
| `update_milestone` | `PATCH /milestones/:milestoneId` |
| `list_milestones` | `GET /projects/:projectKey/milestones` |
| `create_milestone` | `POST /projects/:projectKey/milestones` |
| `list_milestone_options` | `GET /projects/:projectKey/milestones/options` |

### modules

| Tool | Route |
| --- | --- |
| `list_modules_all_projects` | `GET /modules` |
| `delete_module` | `DELETE /modules/:moduleId` |
| `get_module` | `GET /modules/:moduleId` |
| `update_module` | `PATCH /modules/:moduleId` |
| `add_issues_to_module` | `POST /modules/:moduleId/issues` |
| `remove_issue_from_module` | `DELETE /modules/:moduleId/issues/:issueId` |
| `list_modules` | `GET /projects/:projectKey/modules` |
| `create_module` | `POST /projects/:projectKey/modules` |
| `list_module_options` | `GET /projects/:projectKey/modules/options` |

### note-boards

| Tool | Route |
| --- | --- |
| `list_note_boards` | `GET /projects/:projectKey/note-boards` |
| `create_note_board` | `POST /projects/:projectKey/note-boards` |
| `delete_note_board` | `DELETE /projects/:projectKey/note-boards/:boardId` |
| `get_note_board` | `GET /projects/:projectKey/note-boards/:boardId` |
| `update_note_board` | `PATCH /projects/:projectKey/note-boards/:boardId` |
| `list_note_board_access_candidates` | `GET /projects/:projectKey/note-boards/access-candidates` |

### notification-preferences

| Tool | Route |
| --- | --- |
| `get_notification_preferences` | `GET /account/notification-preferences` |
| `update_notification_preferences` | `PATCH /account/notification-preferences` |
| `get_project_notification_preferences` | `GET /projects/:projectKey/notification-preferences` |
| `update_project_notification_preferences` | `PUT /projects/:projectKey/notification-preferences` |

### notification-settings

| Tool | Route |
| --- | --- |
| `get_team_notification_settings` | `GET /teams/:teamId/notification-settings` |
| `update_team_notification_settings` | `PUT /teams/:teamId/notification-settings` |

### notifications

| Tool | Route |
| --- | --- |
| `delete_notifications` | `DELETE /notifications` |
| `list_notifications` | `GET /notifications` |
| `delete_notification` | `DELETE /notifications/:id` |
| `mark_notification_read` | `POST /notifications/:id/read` |
| `snooze_notification` | `POST /notifications/:id/snooze` |
| `mark_all_notifications_read` | `POST /notifications/read-all` |
| `get_unread_notification_count` | `GET /notifications/unread` |

### project-templates

| Tool | Route |
| --- | --- |
| `list_project_templates` | `GET /teams/:teamId/project-templates` |
| `get_project_template` | `GET /teams/:teamId/project-templates/:templateId` |
| `list_workspace_project_templates` | `GET /workspaces/:workspaceId/project-templates` |
| `create_project_template` | `POST /workspaces/:workspaceId/project-templates` |
| `delete_project_template` | `DELETE /workspaces/:workspaceId/project-templates/:templateId` |
| `get_workspace_project_template` | `GET /workspaces/:workspaceId/project-templates/:templateId` |
| `update_project_template` | `PATCH /workspaces/:workspaceId/project-templates/:templateId` |
| `export_project_template` | `GET /workspaces/:workspaceId/project-templates/:templateId/export` |
| `unpublish_project_template` | `DELETE /workspaces/:workspaceId/project-templates/:templateId/publication` |
| `publish_project_template` | `POST /workspaces/:workspaceId/project-templates/:templateId/publication` |
| `import_project_template` | `POST /workspaces/:workspaceId/project-templates/import` |
| `preview_project_template_import` | `POST /workspaces/:workspaceId/project-templates/import/preview` |
| `preview_project_template` | `POST /workspaces/:workspaceId/project-templates/preview` |

### projects

| Tool | Route |
| --- | --- |
| `list_projects` | `GET /projects` |
| `delete_project` | `DELETE /projects/:projectKey` |
| `get_project` | `GET /projects/:projectKey` |
| `update_project` | `PATCH /projects/:projectKey` |
| `copy_project` | `POST /projects/:projectKey/copy` |
| `update_project_preferences` | `PATCH /projects/:projectKey/preferences` |
| `get_project_settings` | `GET /projects/:projectKey/settings` |
| `update_project_settings` | `PATCH /projects/:projectKey/settings` |
| `get_project_auto_archive` | `GET /projects/:projectKey/settings/auto-archive` |
| `update_project_auto_archive` | `PATCH /projects/:projectKey/settings/auto-archive` |
| `update_project_estimates` | `PATCH /projects/:projectKey/settings/estimates` |
| `get_project_subtask_automations` | `GET /projects/:projectKey/settings/subtasks` |
| `update_project_subtask_automations` | `PATCH /projects/:projectKey/settings/subtasks` |
| `search_projects` | `GET /projects/search` |

### roles

| Tool | Route |
| --- | --- |
| `list_permission_catalog` | `GET /permission-catalog` |
| `list_roles` | `GET /teams/:teamId/roles` |
| `create_role` | `POST /teams/:teamId/roles` |
| `delete_role` | `DELETE /teams/:teamId/roles/:roleId` |
| `update_role` | `PATCH /teams/:teamId/roles/:roleId` |
| `get_role_usage` | `GET /teams/:teamId/roles/:roleId/usage` |
| `list_role_options` | `GET /teams/:teamId/roles/options` |

### share

| Tool | Route |
| --- | --- |
| `unshare_document` | `DELETE /documents/:documentId/share` |
| `share_document` | `POST /documents/:documentId/share` |
| `unshare_issue` | `DELETE /issues/:issueId/share` |
| `share_issue` | `POST /issues/:issueId/share` |
| `list_issue_shared_documents` | `GET /issues/:issueId/share/documents` |
| `revoke_project_shares` | `DELETE /projects/:projectKey/shares` |
| `list_project_shares` | `GET /projects/:projectKey/shares` |
| `unshare_view` | `DELETE /views/:viewId/share` |
| `share_view` | `POST /views/:viewId/share` |

### supervision

| Tool | Route |
| --- | --- |
| `list_blocked_issues` | `GET /blocked` |
| `get_brief` | `GET /brief` |
| `mark_brief_seen` | `POST /brief/seen` |
| `get_brief_summary` | `GET /brief/summary` |
| `list_my_decisions` | `GET /decisions` |
| `answer_decision` | `POST /decisions/:decisionId/answer` |
| `withdraw_decision` | `POST /decisions/:decisionId/withdraw` |
| `list_issue_decisions` | `GET /issues/:issueId/decisions` |
| `ask_decision` | `POST /issues/:issueId/decisions` |
| `clear_issue_waiting` | `DELETE /issues/:issueId/waiting` |
| `get_issue_waiting` | `GET /issues/:issueId/waiting` |
| `set_issue_waiting` | `PUT /issues/:issueId/waiting` |
| `delete_project_update` | `DELETE /project-updates/:updateId` |
| `update_project_update` | `PATCH /project-updates/:updateId` |
| `get_project_health` | `GET /projects/:projectKey/health` |
| `list_project_updates` | `GET /projects/:projectKey/updates` |
| `create_project_update` | `POST /projects/:projectKey/updates` |

### teams

| Tool | Route |
| --- | --- |
| `list_teams` | `GET /teams` |
| `create_team` | `POST /teams` |
| `delete_team` | `DELETE /teams/:teamId` |
| `get_team` | `GET /teams/:teamId` |
| `update_team` | `PATCH /teams/:teamId` |
| `leave_team` | `POST /teams/:teamId/leave` |
| `list_team_members` | `GET /teams/:teamId/members` |
| `remove_team_member` | `DELETE /teams/:teamId/members/:userId` |
| `update_team_member` | `PATCH /teams/:teamId/members/:userId` |
| `get_team_project_defaults` | `GET /teams/:teamId/project-defaults` |
| `update_team_project_defaults` | `PATCH /teams/:teamId/project-defaults` |
| `list_team_projects` | `GET /teams/:teamId/projects` |
| `create_project` | `POST /teams/:teamId/projects` |
| `get_team_project` | `GET /teams/:teamId/projects/:projectId` |
| `archive_project` | `POST /teams/:teamId/projects/:projectId/archive` |
| `list_team_project_members` | `GET /teams/:teamId/projects/:projectId/members` |
| `restore_project` | `POST /teams/:teamId/projects/:projectId/restore` |
| `list_team_project_options` | `GET /teams/:teamId/projects/options` |

### views

| Tool | Route |
| --- | --- |
| `list_views` | `GET /projects/:projectKey/views` |
| `create_view` | `POST /projects/:projectKey/views` |
| `reorder_views` | `PUT /projects/:projectKey/views/reorder` |
| `reset_view_tab_row` | `DELETE /projects/:projectKey/views/tab-row` |
| `arrange_view_tab_row` | `PUT /projects/:projectKey/views/tab-row` |
| `delete_view` | `DELETE /views/:viewId` |
| `update_view` | `PATCH /views/:viewId` |
| `unfavorite_view` | `DELETE /views/:viewId/favorite` |
| `favorite_view` | `PUT /views/:viewId/favorite` |
| `show_view` | `DELETE /views/:viewId/hidden` |
| `hide_view` | `PUT /views/:viewId/hidden` |
| `publish_view` | `POST /views/:viewId/publish` |

### webhooks

| Tool | Route |
| --- | --- |
| `list_webhooks` | `GET /projects/:projectKey/webhooks` |
| `create_webhook` | `POST /projects/:projectKey/webhooks` |
| `list_webhook_event_types` | `GET /projects/:projectKey/webhooks/event-types` |
| `delete_webhook` | `DELETE /webhooks/:webhookId` |
| `update_webhook` | `PATCH /webhooks/:webhookId` |
| `list_webhook_deliveries` | `GET /webhooks/:webhookId/deliveries` |
| `rotate_webhook_secret` | `POST /webhooks/:webhookId/secret` |

### workspaces

| Tool | Route |
| --- | --- |
| `list_workspaces` | `GET /workspaces` |
| `delete_workspace` | `DELETE /workspaces/:workspaceId` |
| `get_workspace` | `GET /workspaces/:workspaceId` |
| `update_workspace` | `PATCH /workspaces/:workspaceId` |
| `get_workspace_dashboard` | `GET /workspaces/:workspaceId/dashboard` |
| `list_workspace_managers` | `GET /workspaces/:workspaceId/managers` |
| `add_workspace_admin` | `POST /workspaces/:workspaceId/managers` |
| `remove_workspace_admin` | `DELETE /workspaces/:workspaceId/managers/:userId` |
| `list_workspace_admin_candidates` | `GET /workspaces/:workspaceId/managers/candidates` |
| `get_workspace_slack_settings` | `GET /workspaces/:workspaceId/slack-settings` |
| `update_workspace_slack_settings` | `PUT /workspaces/:workspaceId/slack-settings` |
