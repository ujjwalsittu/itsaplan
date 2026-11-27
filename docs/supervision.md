# Supervision

Supervision shows what is stuck, what waits on you and where each project is heading. It covers the
Brief, waiting-on, the blocked list, decision requests, project updates, the Needs action inbox and the
Slack app.

## The Brief

`/brief` lists, for the projects you can read:

- **Needs me:** open issues assigned to you, issues with an unread mention in the last 14 days, and
  open decisions asked of you.
- **Blocked:** the blocked list below.
- **Done since last seen:** issues completed since your last visit, grouped by project. The window
  is at most 7 days back. Mark the Brief as seen to move it forward.
- **Milestones due:** milestones with open issues due within 7 days, overdue ones included.
- **Projects:** projects with open issues or an update in the last 30 days, with health and
  predicted finish.

### AI summary

An optional summary tops the Brief. Pick one internal agent in account preferences under Brief
summary. The agent must have chat on and be attached to a project where you can read agents.

- The agent's own model provider receives the identifiers, titles, states, priorities, dates and
  reason kinds of the Brief items. It receives no descriptions or comments.
- It covers only the projects of the agent's team.
- The agent's run-refusal hook applies. When it refuses, or the call fails, the Brief shows no
  summary.
- A summary is cached for an hour for the same items.
- The call is traced and its tokens are counted in the agent's analytics under the agent's lowest
  project where you can read agents.

## Waiting on

An issue can wait on a project member or on free text, with a note. Set it from the issue
properties, or clear it when the wait is over. An issue has at most one open wait. Only people can
be named: an AI agent is not a member you can wait on.

## Blocked list

An open issue is listed when any of these hold:

- **blocked_by:** it has a blocker that is not completed or canceled.
- **waiting_on:** it has an open wait.
- **stale:** it is in a started column and has had no activity for 7 days.

Each row shows all of its reasons. Archived, completed and canceled issues are never listed.

The issue list has a Waiting filter for issues with an open wait, and the board marks such cards.

## Decisions

A decision asks one project member a question about an issue. With options, the answer must be one
of them. Without options, it is free text.

- **Ask:** anyone who can edit the issue, to another human member of the project. You cannot ask
  yourself or a deactivated account. The member is notified, and the asker follows the issue. One
  asker can have at most 20 open decisions with one member.
- **Answer:** only the asked member, once, while their account is active and they can read the
  issue. An archived project takes no answers. The answer is posted as a comment on the issue. The
  comment notifies the issue's watchers but nobody it mentions, so a handle in the question starts
  no agent run.
- **Withdraw:** the asker or the asked member, while the decision is open.

When an issue moves to another project, its decisions move with it. An open decision asked of
someone who is not a member of the target project is withdrawn. A wait on such a person is
cleared.

The asked member is notified on the channels they turned on for the Decision event in their
notification settings. Email and Slack are on by default. The Slack message has one button per option. A click
answers the decision as the linked It's a Plan account.

## Project updates

A project update is a note with a health: `on_track`, `at_risk` or `off_track`. Members who can
edit work items post them from the project's Updates page. The newest update sets the project's
health.

The author, or an owner of the project or its team, can edit or delete an update. A new update
goes to the project's other members as an inbox notification of type `project_update`. The Project update
event in the notification settings sets the channels; the inbox is always on and email,
Telegram, Slack and push are off by default. An edit
notifies nobody. Webhooks get `project_update.created`, `.updated` and `.deleted`, with ids and
health only.

Predicted finish is the projected date of the burn-up forecast over the last 90 days with a
4-week window, the same date the dashboard Burnup widget shows by default. With nothing closed in
the window or nothing left to do there is no prediction.

Without an update, health compares the share of finished issues in the project against the time
from the project's creation to the target date, like an initiative's health. A finish predicted after
the target turns an on-track result into `at_risk`. The target date is the latest target date among
milestones that still have open issues; without one the project is `on_track`. A milestone has a
`health` too, measured from its creation to its target date, or none when it has no issues or no
target date.

## Needs action

The inbox button Needs action is a preset of the inbox filters: types mentioned, assigned and decision,
with read and snoozed notifications hidden. It is active while the filters match the preset, and Mark
all as read applies the current filters. An MCP client asks for the same list with
`types=mentioned,assigned,decision`, `includeRead=false` and `includeSnoozed=false`.

## Slack app

### Set up

1. Create an app at `api.slack.com/apps` and install it in your Slack workspace.
2. Under OAuth & Permissions, add the bot scopes `chat:write` and `im:write`, and the redirect URL
   shown in the settings. Reinstall the app after a scope change. Copy the client ID and client
   secret from Basic Information.
3. Under Interactivity & Shortcuts, turn Interactivity on and paste the Interactivity URL shown in
   the settings. It is `{API_URL}/slack/interactivity`.
4. Paste the bot token, client ID, client secret and signing secret from the app into the
   settings. An empty signing secret field keeps the stored one.
5. Each person links their Slack account in their notification settings. Only linked accounts get messages and
   can click buttons.

The instance app is set in god mode Slack settings. A workspace can set its own app in its Slack
settings. A button click is verified with the signing secret of the app that serves the decision's
project.

### Daily messages

Each linked person gets at most one direct message a day with the Brief, and one with the
milestones due by tomorrow, from 09:00 in the timezone set in their preferences. The timezone is
UTC when none is set. The api checks every 5 minutes and queues the messages on the first check
after 09:00. The worker sends them and retries a send that failed for a temporary reason. A message that would list nothing is
not sent. The Digest event in the notification settings turns both off for the account, and its
Slack channel is on by default.

A person gets the direct messages from one app: the instance app first, then the workspace app with
the lowest workspace id. The messages cover only the projects that app serves.

## MCP tools

| Tool                    | Purpose                                     |
| ----------------------- | ------------------------------------------- |
| `get_issue_waiting`     | read what an issue waits on                 |
| `set_issue_waiting`     | set what an issue waits on                  |
| `clear_issue_waiting`   | clear the wait                              |
| `list_blocked_issues`   | the blocked list                            |
| `list_issue_decisions`  | decisions of one issue                      |
| `ask_decision`          | ask a member a question                     |
| `answer_decision`       | answer a decision asked of you              |
| `withdraw_decision`     | withdraw a decision                         |
| `list_my_decisions`     | decisions asked of you                      |
| `list_project_updates`  | a project's updates                         |
| `create_project_update` | post an update                              |
| `update_project_update` | edit an update (author or project owner)    |
| `delete_project_update` | delete an update (author or project owner)  |
| `get_project_health`    | health and predicted finish of a project    |
| `get_brief`             | the Brief                                   |

In an agent run, the list tools cover only the run's project.

Internal agents read waits, decisions, the blocked list, project updates and project health
without being granted anything. They can be granted `ask_decision`, `withdraw_decision`,
`set_issue_waiting`, `clear_issue_waiting`, `create_project_update` and `update_project_update`.
Answering is for people
only: no internal agent gets `answer_decision` or `list_my_decisions`.
