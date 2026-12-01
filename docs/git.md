# Repositories and pull requests

A project links to repositories on GitHub, GitLab, Gitea, Forgejo and Bitbucket. Branches, pull
requests and commits link to the issues they name. Pull request events move those issues
between columns. Repository issues sync with the project's issues, one way or both ways.

GitHub has every feature on this page. [Provider differences](#provider-differences) lists what
the other providers lack.

## Connect a repository

1. A team owner or manager adds a provider account in the team's integration settings, with an
   access token. The token is encrypted at rest. The instance reads the token's own login and
   stores it on the connection.
2. In the project's repository settings, **Connect repository** lists the repositories the
   account can manage. Connect up to 50 at a time.
3. The instance creates a webhook in each repository. It sends events to
   `<API_URL>/webhooks/git/<id>`, signed with the project's webhook secret. See
   [Git webhooks on a private instance](self-hosting.md#git-webhooks-on-a-private-instance) when
   the API is not public.

A GitHub token needs Metadata read, and Webhooks, Pull requests and Issues write access.

The managed webhook subscribes to these events:

| Provider       | Events                                                                                                      |
| -------------- | ----------------------------------------------------------------------------------------------------------- |
| GitHub         | `pull_request`, `pull_request_review`, `check_run`, `check_suite`, `status`, `create`, `delete`, `push`     |
| GitLab         | merge request, pipeline, push                                                                               |
| Gitea, Forgejo | `pull_request`, `create`, `delete`                                                                          |
| Bitbucket      | `pullrequest:created`, `pullrequest:updated`, `pullrequest:fulfilled`, `pullrequest:rejected`, `repo:branch_created`, `repo:branch_deleted` |

While issue sync is on for the repository, the webhook also gets issue and comment events
(`issues` and `issue_comment`; GitLab issue and note events). Turning issue sync on or off
updates the webhook.

A webhook made before an event was added to this list keeps its old events. Saving the
provider token again, or regenerating the project's webhook secret, updates every managed
webhook to the current list.

A repository can also be connected by a webhook made by hand, with the payload URL and secret
from the settings page. Such a repository links pull requests but never syncs issues.

A webhook delivery is checked against the project secret. A delivery id seen before is
skipped, so a redelivery repeats nothing. While the integration is off, deliveries are
recorded and do nothing else.

## How issues link

An issue key is the project key, a dash and the issue number, such as `KEY-42`. Case does not
matter. A key of another project, or of an archived issue, is ignored.

- **Branch:** a key at the start of the branch name or right after a `/`, followed by the end,
  `-`, `_` or `/`. `feature/KEY-42-login` links `KEY-42`.
- **Pull request:** any key in the title or the description, as a word of its own, and any key
  in the source branch. No magic word is needed. A branch link becomes a pull request link when
  the pull request opens.
- **Commit:** any key in a pushed commit message. A commit link has the SHA, message, author and
  URL. Commits link on GitHub only, from `push` events. GitHub puts at most 20 commits in one
  push event, so older commits of a larger push do not link. Commits move no issue.

**Copy branch name** in the issue's development panel copies `key-42-title-slug` in lower case.
A branch made from it links the issue.

### Magic words

A magic word is followed by one or more keys, separated by commas or `and`:
`Fixes KEY-1, KEY-2 and KEY-3`. A colon after the word is allowed.

- **Closing words:** close, closes, closed, closing, fix, fixes, fixed, fixing, resolve,
  resolves, resolved, resolving, complete, completes, completed, completing, implement,
  implements, implemented, implementing.
- **Non-closing words:** ref, refs, references, part of, related to, relates to, contributes to,
  toward, towards.
- **Skip words:** skip, ignore. A key after a skip word is not linked by that pull request or
  commit, and an earlier link of the pull request to that issue is removed.

A key named by both a closing and a non-closing word counts as closing.

### Which keys move issues

A pull request links every key it names. Only some keys take part in automations:

| Key                                         | Linked | Moved on open, draft, review | Moved on merge |
| ------------------------------------------- | ------ | ---------------------------- | -------------- |
| In the title                                | yes    | yes                          | yes            |
| In the source branch                        | yes    | yes                          | yes            |
| After a closing word, closing words on      | yes    | yes                          | yes            |
| After a closing word, closing words off     | yes    | no                           | no             |
| After a non-closing word                    | yes    | yes                          | no             |
| Elsewhere in the description                | yes    | no                           | no             |

## Automations

The project's repository settings set a column for each step. An empty column turns that step
off, except the merge step, where it means the project's first completed column.

| Setting                   | Moves the issue when                                                            |
| ------------------------- | ------------------------------------------------------------------------------- |
| When a draft              | a draft pull request opens, or a pull request turns back into a draft           |
| When opened               | a pull request opens or reopens as ready, or a draft is marked ready for review |
| When review is requested  | a review is requested                                                           |
| When merged               | the pull request merges into the repository's default branch                    |

- Moves only go forward. Columns are ordered by state type (backlog, unstarted, started, then
  completed and canceled), then by position. An issue never leaves a completed or canceled
  column.
- The merge step waits until every pull request linked to the issue is merged or closed.
- A merge into another branch moves nothing. When the delivery does not name the default
  branch, as on most Bitbucket deliveries, any merge counts.
- A move skips a column that is at its WIP limit, and a move the user made in the meantime
  wins.
- An issue moved to another project keeps its links, but this project's columns do not apply.
- Every move is made as the provider, with the same activity entry, outgoing webhooks, subtask
  automation and notifications as a move by a user. An opened pull request is recorded in the
  issue's activity even when no open column is set.

**Closing words** (on by default): off, a key after a closing word only links. A key in the
title or the branch still moves.

**Comment on linked pull requests** (on by default): when a pull request links new issues, the
provider account posts a comment on it with links to them.

## Review state and checks

The development panel shows, for each pull request, its state, author, base branch, review
state and checks, and the commits linked to the issue.

- **Review state:** each reviewer counts with their latest review. A comment keeps a
  reviewer's earlier approval or change request. A dismissal replaces it. The pull request is
  "changes requested" while any reviewer requests changes, else "approved" while any reviewer
  approved.
- **Checks:** GitHub `check_run`, `check_suite` and `status` events, and GitLab pipelines. A
  check suite is stored as a check named after its app only while the commit has no check run
  of that app; the first check run of the app replaces it. A push to the pull request removes
  the checks of earlier head commits.
- Titles of pull requests and commits, authors and check names are stored with at most 500
  characters.

### Flags

Two flags show in the panel header and as icons on board cards:

- **Checks failing:** an open pull request of the issue has a failed pipeline or a failed check
  on its current head commit.
- **Changes requested:** an open pull request of the issue has the review state "changes
  requested".

A draft counts as open. Merged and closed pull requests do not count. The issue list API
returns both flags, so board cards need no extra request.

## Link existing pull requests

When a repository is connected with the integration on, the instance starts linking the
repository's open pull requests that name an issue. The connect request does not wait for it.
A failure is shown on the repository like a sync error. **Link existing pull requests** in the
repository's issue sync settings does the same at any time and waits for the result.

- It reads at most 300 open pull requests, the most recently updated first.
- It links them the way a webhook delivery does.
- It moves no issue and posts no comment.

The MCP tool is `backfill_git_repository_pull_requests`.

## Issue sync

Each connected repository has an issue sync mode: off, one-way or two-way. Bitbucket
repositories cannot sync issues.

**Both modes:**

- A new repository issue becomes an issue in the column set for new issues, or the first
  column. Its labels and type come from the label mapping, its assignee from the user mapping.
- **Import open issues** creates an issue for each open repository issue. An issue already
  linked is skipped.
- Moving a linked issue into a completed or canceled column closes the repository issue.
  Moving it out reopens it. A canceled column closes a GitHub issue as "not planned".
- A linked issue moved to another project stops syncing.

**Two-way, from the repository:** a change of title, description, labels, open or closed state,
or assignees updates the issue. Only the fields the change touched are copied.

- A closed repository issue moves the issue to the first completed column, or to the first
  canceled column when GitHub closed it as "not planned". A reopened one moves to the column for
  new issues.
- Labels follow the label mapping. A repository label that is not mapped is ignored. Labels of
  the issue that the repository does not map stay.
- A newly mapped label of an issue type sets the type. A removed label never clears it.
- Assignees go through the user mapping. The issue gets the first mapped login who can be
  assigned in the project. An unmapped login is ignored. The assignee is removed only when the
  repository unassigns the login mapped to them.

**Two-way, to GitHub:** a change of the issue updates the GitHub issue:

- title, description (Markdown) and open or closed state;
- labels, by name: a mapped label by its repository name, any other label by its own name.
  Labels missing in the repository are created. GitHub labels that stand for nothing in the
  project stay on the GitHub issue;
- assignee: the login mapped to the issue's assignee, or none. It replaces the GitHub issue's
  mapped assignees; GitHub assignees that no member is mapped to stay.

GitLab, Gitea and Forgejo get only the open or closed state, as in one-way mode.

### Echo suppression and conflicts

- The instance stores a hash of each synced field (title, description, labels, assignee) per
  linked issue. A push sends only the fields whose hash differs, and nothing when none does.
- A GitHub delivery is skipped as the echo of a push when every field it changed has the
  stored hash and its open or closed state is the stored one. The sender is not checked, so
  an edit the token owner makes on GitHub is applied.
- A change the sync made to an issue is not sent back to the repository.
- A link without hashes, made before field sync or while the repository was not two-way, takes
  its fields as in sync. Its first change here sends only the fields that change made and the
  state, then stores the hashes. Switching a repository to two-way clears the hashes of its
  links.
- Last write wins. After a repository change is applied, the hashes of the fields it changed
  are taken from the issue as it is then. The other hashes stay, so a change GitHub refused
  earlier is sent with the next push. Every change from the repository is recorded in the
  issue's activity as made by the provider.

### Comments

**Copy comments** is a per-repository setting, off by default. It works in both modes.

- **From the repository:** a comment written on a linked repository issue is added to the
  issue. Its author is the mapped member; an unmapped author shows as the login and the
  provider, such as `octocat (GitHub)`. Mentions in it notify nobody. An edit or a deletion in
  the repository does the same to that comment.
- **To GitHub, two-way only:** a comment written on the issue is posted to the GitHub issue.
  The token posts as one user, so the comment starts with `**Author name** wrote:`. Editing or
  deleting the comment does the same on GitHub. Only comments posted from here are edited or
  deleted on GitHub; a comment that came from GitHub is never changed there.
- A GitHub edit of a comment posted from here keeps the author line on GitHub; the comment
  here gets the text without it.
- A comment delivery for a comment already linked is not added again. A new GitHub comment
  whose sender is the connection's own login and whose text starts with an author line is
  skipped: it is a comment posted from here whose link is not stored yet. Any other comment of
  the token owner is added.
- An edit that leaves the text here as it is changes nothing.

### New issues open GitHub issues

A new issue opens a GitHub issue and links to it when all of these hold:

- the project has exactly one repository with two-way sync;
- that repository is on GitHub;
- its **Open GitHub issues** setting (`createIssues`) is on, which is the default;
- the issue was created in the web app, through the REST API or over MCP.

Imported issues and issues the sync created from a repository issue open none. An issue created
in a closed column closes its GitHub issue right after.

The link is stored after GitHub answers. When the `issues` delivery of the new GitHub issue
comes from the token owner first, it waits up to three seconds for the link before it creates
an issue, so the opening does not create a second one.

## User mapping

A user mapping says which member a provider login stands for. Assignees and comment authors
go through it. Mappings belong to a provider account, so every project that uses the account
shares them.

- Open **Map users** on a provider account in the team's integration settings. A team owner or
  manager can edit mappings.
- A login and a member each have one mapping per account. Setting one replaces an existing
  mapping of either.
- The member must be a member of one of the team's projects.
- For GitHub, the dialog lists up to 100 logins that can be assigned in the account's connected
  repositories. An unmapped login is offered the member whose email is the login's public
  email. Other providers list only the logins already mapped.

MCP tools: `list_git_user_mappings`, `set_git_user_mapping`, `delete_git_user_mapping`,
`suggest_git_user_mappings`.

## Errors

A sync failure, such as a token without Issues write access, is stored on the repository and
shown under it in the project's repository settings. The change made in the project stays. The
next sync that succeeds clears the error. A webhook error, shown as "Needs attention", stays
until the webhook is updated without one.

## Provider differences

| Feature                               | GitHub                   | GitLab                       | Gitea, Forgejo       | Bitbucket    |
| ------------------------------------- | ------------------------ | ---------------------------- | -------------------- | ------------ |
| Branch and pull request links         | yes                      | yes                          | yes                  | yes          |
| Commit links                          | yes                      | no                           | no                   | no           |
| Draft step                            | yes                      | yes                          | on open only         | on open only |
| Ready for review                      | yes                      | yes                          | no                   | no           |
| Review requested step                 | yes                      | no                           | no                   | no           |
| Review state                          | yes                      | no                           | no                   | no           |
| Checks                                | checks, suites, statuses | pipelines                    | no                   | no           |
| Pull request author                   | yes                      | only on links read from the API | yes               | yes          |
| Link existing pull requests           | yes                      | yes                          | yes                  | yes          |
| Issue sync from the repository        | yes                      | yes, without assignees       | yes                  | no           |
| Comment sync from the repository      | create, edit, delete     | create, edit                 | create, edit, delete | no           |
| Issue state to the repository         | yes                      | yes                          | yes                  | no           |
| Title, body, labels, assignee to it   | two-way                  | no                           | no                   | no           |
| Comments to the repository            | two-way                  | no                           | no                   | no           |
| New issues open repository issues     | yes                      | no                           | no                   | no           |
| User mapping suggestions              | yes                      | no                           | no                   | no           |

The managed Gitea and Forgejo webhook subscribes to no review, status or push events, so
those features are not available there. GitLab never syncs a confidential issue. GitLab sends
no event for a deleted comment.
