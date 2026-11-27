# Supervision

The code is in `apps/api/src/modules/supervision`. User-facing behaviour is in
`docs/supervision.md`.

## Daily Slack messages

`slack-digest.ts` runs from the api's background loop every 5 minutes. It queues two messages per
user per local day in `notification_delivery`: the Brief and the milestone alert. Both are queued
once the user's local clock passes 09:00. The worker sends them with the retries and backoff of
every other notification. A user whose default `slackEvents.digest` is off is skipped.

Several api replicas run the loop. A replica claims the day in the transaction that inserts the
row: a conditional `UPDATE` on `brief_visit` sets `slack_brief_sent_on` or `slack_alerts_sent_on`
to the local date only when it is empty or older. Only the replica whose update returns a row
inserts. A pass that fails before the commit leaves the day unclaimed, so a later pass retries.

The row has no `project_id`. Its `workspace_id` is the workspace of the user's lowest project id
that the chosen app serves, and `payload.slackApp` is `slackAppFingerprint` of that app's token.
The worker resolves the app with `slackAppForWorkspace` and fails the row for good when the
fingerprint differs, so a brief about one tenant's projects never goes out through an app another
tenant installed later.

Deploy the worker together with or before the api: an older worker fails these project-less rows.

## One app per user per day

`slackTargets` ranks the apps: the instance app first, then workspace apps by workspace id. A
project is served by the app `slackAppForProject` returns for it. A user is sent the messages by
the first ranked app that is installed in a Slack workspace the user has linked and that serves at
least one project the user can read. The Brief covers only the projects that app serves, because
another app in the same Slack workspace can belong to another tenant.

The limitation: a user whose projects are served by several apps gets the messages for one app's
projects only. The rest are on `/brief`.

## Interactivity

`slack-interactivity.ts` handles `POST /slack/interactivity`. It is mounted on the root app and has
no session. The signature is the authentication:

1. The body is read as text, because the signature covers the exact bytes.
2. The timestamp must be within 5 minutes. The signature is `v0=` plus HMAC-SHA256 of
   `v0:{timestamp}:{body}`, compared in constant time.
3. The signing secret is the one of the app that serves the decision's project
   (`slackAppForProject`), and the click's Slack workspace must be that app's workspace.

The app is chosen from the decision, not from the request. Another app installed in the same Slack
workspace can belong to another tenant, and its secret proves nothing about this decision. Every
failure is the same 401, so a decision's existence does not show.

An action id whose decision id is above the Postgres integer range gets the same 401. A body over
200000 characters is refused with 400.

The Slack user must be linked in `user_slack_account`. Before it answers, the click makes the
checks the answer route's guard makes on a session: the project is not archived
(`assertProjectWritable`) and the linked user holds `work_items` read (`assertPermission`). It
then calls `answerDecision` as that user, so the normal rules apply: only the asked person
answers, once, while their account is active. The reply to Slack goes
to `response_url`, which must be `https://hooks.slack.com`, and is not awaited because Slack waits
3 seconds.

## Brief visibility

`index.ts` resolves the projects for `/brief`, `/blocked` and `/decisions` with
`readableProjectIds(userId, [['work_items', 'read']])`. When the request comes from an agent run
(`boundProjectId` in `#shared/mcp-request`), the list is limited to the run's project. Every query
in `brief.ts` and `blocked.ts` takes that list, so a person or an agent sees nothing outside it.

## Summary checks

`brief-summary.ts` runs these checks before it calls a model. Any failure returns an empty
summary and never fails the Brief:

- `usableSummaryAgent`: the agent is internal, has chat on, and is attached to a project where the
  user holds `ai_agents` read. The lowest such project id carries the run.
- `runRefusal`: the agent's extension hook may refuse the run.
- `narrowBrief`: the input is limited to the projects of the agent's team. When that leaves no
  needs-me, blocked, done or milestone item, no model is called.

The call has no tools and no memory, and the summary prompt replaces the agent's instructions. It
registers with the Mastra container, so the trace and the team's analytics count it under the
agent and that project. Model output is cached in memory for an hour per user, agent and item set.
