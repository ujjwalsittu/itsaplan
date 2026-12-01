import { createHmac, timingSafeEqual } from 'node:crypto';

// The provider adapters behind the one inbound webhook receiver. An adapter
// recognises a delivery by its headers, verifies it with the credential its
// platform sends, and normalizes pull request, CI and issue events for the handler.

// A pull request delivery in provider-neutral form. `defaultBranch` is null when
// the payload does not carry it, which turns off the merged-into-default-branch
// check for that delivery.
export type GitProviderKey = 'github' | 'gitlab' | 'gitea' | 'forgejo' | 'bitbucket';
export type PullRequestState = 'open' | 'merged' | 'closed';
export type PipelineStatus = 'pending' | 'running' | 'success' | 'failed' | 'canceled' | 'skipped';

// 'opened' covers a reopen too. Only GitHub, Gitea and Forgejo report review requests; GitLab
// reports a draft change as an update with a changes diff.
export interface PullRequestEvent {
  kind: 'pull_request';
  action:
    | 'opened'
    | 'ready_for_review'
    | 'converted_to_draft'
    | 'review_requested'
    | 'updated'
    | 'merged'
    | 'closed';
  number: number;
  title: string;
  body: string;
  url: string | null;
  repo: string;
  sourceBranch: string | null;
  targetBranch: string;
  headSha: string | null;
  defaultBranch: string | null;
  draft: boolean;
  author: string | null;
}

export interface BranchEvent {
  kind: 'branch';
  action: 'created' | 'deleted';
  repo: string;
  branch: string;
  url: string | null;
  headSha: string | null;
  defaultBranch: string | null;
}

export interface PushedCommit {
  sha: string;
  message: string;
  author: string | null;
  url: string | null;
}

export interface PushEvent {
  kind: 'push';
  repo: string;
  branch: string;
  commits: PushedCommit[];
}

export interface PipelineEvent {
  kind: 'pipeline';
  repo: string;
  pullRequestNumber: number | null;
  headSha: string | null;
  status: PipelineStatus;
  url: string | null;
}

export interface CheckEvent {
  kind: 'check';
  repo: string;
  pullRequestNumbers: number[];
  headSha: string;
  externalId: string;
  appId: string;
  name: string;
  status: PipelineStatus;
  url: string | null;
}

export type ReviewState = 'approved' | 'changes_requested' | 'commented' | 'dismissed';

// Only GitHub, Gitea and Forgejo send reviews as their own event.
export interface ReviewEvent {
  kind: 'review';
  repo: string;
  pullRequestNumber: number;
  reviewer: string;
  state: ReviewState;
}

// A repository issue as it stands after the change a delivery reports. The sync applies
// the whole state, so every action that changes something becomes 'updated'.
export interface IssueSnapshot {
  number: number;
  title: string;
  body: string;
  url: string | null;
  state: 'open' | 'closed';
  // Only GitHub says why an issue was closed; 'not_planned' maps to a canceled column.
  stateReason: 'completed' | 'not_planned' | null;
  labels: string[];
  author: string | null;
  // Logins; GitLab issues carry none, so their assignees never sync.
  assignees: string[];
}

export type IssueField = 'title' | 'body' | 'labels' | 'state' | 'assignees';

export interface IssueEvent extends IssueSnapshot {
  kind: 'issue';
  action: 'opened' | 'updated';
  repo: string;
  // The fields this change touched. Only those are copied, so an edit made here to a
  // field the repository did not change is kept.
  changed: IssueField[];
  // Who made the change. A change made with the connection's own token is skipped.
  sender: string | null;
}

export interface IssueCommentEvent {
  kind: 'issue_comment';
  action: 'created' | 'edited' | 'deleted';
  repo: string;
  number: number;
  // The repository's id of the comment, which links it to the comment here.
  commentId: string | null;
  body: string;
  author: string | null;
  sender: string | null;
}

export type GitEvent =
  | PullRequestEvent
  | BranchEvent
  | PushEvent
  | PipelineEvent
  | CheckEvent
  | ReviewEvent
  | IssueEvent
  | IssueCommentEvent;

export type DeliveryHeaders = Record<string, string | undefined>;

export interface GitProvider {
  key(headers: DeliveryHeaders): GitProviderKey;
  // The actor of the activity entry the delivery creates. Gitea and Forgejo share
  // an adapter, so the name comes from the headers rather than a fixed string.
  label(headers: DeliveryHeaders): string;
  matches(headers: DeliveryHeaders): boolean;
  verify(secret: string, rawBody: string, headers: DeliveryHeaders): boolean;
  deliveryId(headers: DeliveryHeaders): string | undefined;
  // The repository the delivery came from, recorded as telemetry for any event.
  repo(payload: unknown): string | undefined;
  parse(payload: unknown, headers: DeliveryHeaders): GitEvent | null;
}

// An HMAC-SHA256 hex digest of the raw body, with or without the "sha256=" prefix
// the platform may put in front of it.
function hmacValid(secret: string, rawBody: string, signature: string | undefined): boolean {
  if (!signature) return false;
  const hex = signature.startsWith('sha256=') ? signature.slice('sha256='.length) : signature;
  const given = Buffer.from(hex, 'hex');
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// A shared token sent as-is, which is how GitLab authenticates a delivery.
function tokenValid(secret: string, token: string | undefined): boolean {
  if (token == null) return false;
  const given = Buffer.from(token);
  const expected = Buffer.from(secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// The pull request URL is rendered as a link in the activity feed. Only http(s)
// passes, so a crafted delivery cannot plant a javascript: href; anything else
// becomes null and the entry carries no link.
function httpUrl(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return ['http:', 'https:'].includes(new URL(url).protocol) ? url : null;
  } catch {
    return null;
  }
}

function refPath(ref: string): string {
  return ref.split('/').map(encodeURIComponent).join('/');
}

// The slice of a GitHub pull_request payload the adapters read. Gitea and Forgejo
// send the same shape.
interface GithubPayload {
  action?: string;
  ref?: string;
  ref_type?: string;
  sha?: string;
  master_branch?: string;
  commits?: {
    id?: string;
    message?: string;
    url?: string;
    author?: { name?: string; username?: string };
  }[];
  pull_request?: {
    number?: number;
    title?: string;
    body?: string | null;
    html_url?: string;
    merged?: boolean;
    draft?: boolean;
    user?: { login?: string };
    base?: { ref?: string };
    head?: { ref?: string; sha?: string };
  };
  check_run?: {
    id?: number;
    name?: string;
    status?: string;
    conclusion?: string | null;
    head_sha?: string;
    html_url?: string;
    details_url?: string | null;
    pull_requests?: { number?: number }[];
    app?: { id?: number };
  };
  check_suite?: {
    id?: number;
    status?: string;
    conclusion?: string | null;
    head_sha?: string;
    url?: string;
    pull_requests?: { number?: number }[];
    app?: { id?: number; name?: string };
  };
  // The commit status event, which has no pull request numbers: it matches by head SHA.
  id?: number;
  state?: string;
  context?: string;
  target_url?: string | null;
  review?: { state?: string; user?: { login?: string } };
  repository?: { full_name?: string; default_branch?: string; html_url?: string };
  issue?: GithubIssue;
  comment?: { id?: number; body?: string | null; user?: { login?: string } };
  sender?: { login?: string };
  // Gitea and Forgejo send comments on pull requests as issue_comment too.
  is_pull?: boolean;
  changes?: { title?: unknown; body?: unknown };
}

// An issue in a GitHub, Gitea or Forgejo payload or API answer; the shapes match.
interface GithubIssue {
  number?: number;
  title?: string;
  body?: string | null;
  html_url?: string;
  state?: string;
  state_reason?: string | null;
  labels?: ({ name?: string } | string)[];
  user?: { login?: string };
  assignees?: { login?: string }[] | null;
  // Set on a pull request, which both hosts also list among issues.
  pull_request?: unknown;
}

export function githubIssueSnapshot(value: unknown): IssueSnapshot | null {
  const issue = value as GithubIssue | null | undefined;
  if (!issue?.number || issue.pull_request) return null;
  const closed = issue.state === 'closed';
  return {
    number: issue.number,
    title: issue.title ?? '',
    body: issue.body ?? '',
    url: httpUrl(issue.html_url),
    state: closed ? 'closed' : 'open',
    stateReason: !closed
      ? null
      : issue.state_reason === 'not_planned'
        ? 'not_planned'
        : 'completed',
    labels: labelNames((issue.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name))),
    author: issue.user?.login ?? null,
    assignees: labelNames((issue.assignees ?? []).map((a) => a?.login)),
  };
}

function labelNames(names: (string | undefined)[]): string[] {
  return [...new Set(names.filter((name): name is string => !!name))];
}

const ALL_ISSUE_FIELDS: IssueField[] = ['title', 'body', 'labels', 'state', 'assignees'];

// GitHub names the label changes labeled and unlabeled, Gitea and Forgejo
// label_updated and label_cleared.
function githubIssueChanges(
  action: string | undefined,
  changes: GithubPayload['changes'],
): IssueField[] | null {
  if (action === 'opened') return ALL_ISSUE_FIELDS;
  if (action === 'closed' || action === 'reopened') return ['state'];
  if (['labeled', 'unlabeled', 'label_updated', 'label_cleared'].includes(action ?? ''))
    return ['labels'];
  if (action === 'assigned' || action === 'unassigned') return ['assignees'];
  if (action !== 'edited') return null;
  const fields: IssueField[] = [];
  if (changes?.title) fields.push('title');
  if (changes?.body) fields.push('body');
  return fields.length > 0 ? fields : ['title', 'body'];
}

function parseGithubIssue(payload: unknown): IssueEvent | null {
  const { action, issue, repository, changes, sender } = payload as GithubPayload;
  const snapshot = githubIssueSnapshot(issue);
  const changed = githubIssueChanges(action, changes);
  if (!snapshot || !changed || !repository?.full_name) return null;
  return {
    kind: 'issue',
    action: action === 'opened' ? 'opened' : 'updated',
    repo: repository.full_name,
    changed,
    sender: sender?.login ?? null,
    ...snapshot,
    // Forgejo sends label_cleared with the issue as it was before the labels went.
    ...(action === 'label_cleared' ? { labels: [] } : {}),
  };
}

function parseGithubIssueComment(payload: unknown): IssueCommentEvent | null {
  const { action, issue, comment, repository, sender, is_pull: isPull } = payload as GithubPayload;
  if (action !== 'created' && action !== 'edited' && action !== 'deleted') return null;
  if (isPull || issue?.pull_request || !issue?.number || !repository?.full_name) return null;
  if (action !== 'deleted' && !comment?.body) return null;
  return {
    kind: 'issue_comment',
    action,
    repo: repository.full_name,
    number: issue.number,
    commentId: comment?.id != null ? String(comment.id) : null,
    body: comment?.body ?? '',
    author: comment?.user?.login ?? null,
    sender: sender?.login ?? null,
  };
}

function githubRepo(payload: unknown): string | undefined {
  return (payload as GithubPayload).repository?.full_name;
}

export function pipelineStatus(status: string | undefined): PipelineStatus | null {
  const value = status;
  if (!value) return null;
  if (value === 'success' || value === 'passed') return 'success';
  if (
    value === 'failure' ||
    value === 'failed' ||
    value === 'error' ||
    value === 'timed_out' ||
    value === 'action_required' ||
    value === 'startup_failure'
  )
    return 'failed';
  if (value === 'cancelled' || value === 'canceled') return 'canceled';
  if (value === 'skipped' || value === 'neutral' || value === 'stale') return 'skipped';
  if (
    value === 'created' ||
    value === 'queued' ||
    value === 'waiting' ||
    value === 'waiting_for_resource' ||
    value === 'preparing' ||
    value === 'pending' ||
    value === 'manual' ||
    value === 'scheduled'
  )
    return 'pending';
  if (value === 'running' || value === 'in_progress') return 'running';
  return null;
}

const PULL_REQUEST_TRANSITIONS = [
  'ready_for_review',
  'converted_to_draft',
  'review_requested',
] as const;

function parseGithubPullRequest(payload: unknown): PullRequestEvent | null {
  const { action, pull_request: pr, repository } = payload as GithubPayload;
  if (!pr?.number || !repository?.full_name) return null;
  const merged = action === 'closed' && pr.merged === true;
  const closed = action === 'closed' && !merged;
  const opened = action === 'opened' || action === 'reopened';
  const transition = PULL_REQUEST_TRANSITIONS.find((value) => value === action);
  // GitHub names a push to the pull request 'synchronize', Gitea and Forgejo 'synchronized'.
  const updated = action === 'edited' || action === 'synchronize' || action === 'synchronized';
  if (!opened && !transition && !updated && !merged && !closed) return null;
  return {
    kind: 'pull_request',
    action: merged ? 'merged' : closed ? 'closed' : opened ? 'opened' : (transition ?? 'updated'),
    number: pr.number,
    title: pr.title ?? '',
    body: pr.body ?? '',
    url: httpUrl(pr.html_url),
    repo: repository.full_name,
    sourceBranch: pr.head?.ref ?? null,
    targetBranch: pr.base?.ref ?? '',
    headSha: pr.head?.sha ?? null,
    defaultBranch: repository.default_branch ?? null,
    draft: pr.draft === true,
    author: pr.user?.login ?? null,
  };
}

// GitHub puts at most 20 commits in a push payload; older ones in a larger push are not linked.
function parseGithubPush(payload: unknown): PushEvent | null {
  const { ref, commits, repository } = payload as GithubPayload;
  if (!ref?.startsWith('refs/heads/') || !repository?.full_name) return null;
  const pushed = (commits ?? []).flatMap((commit) =>
    commit.id && commit.message
      ? [
          {
            sha: commit.id,
            message: commit.message,
            author: commit.author?.username || commit.author?.name || null,
            url: httpUrl(commit.url),
          },
        ]
      : [],
  );
  if (pushed.length === 0) return null;
  return {
    kind: 'push',
    repo: repository.full_name,
    branch: ref.slice('refs/heads/'.length),
    commits: pushed,
  };
}

function parseGithubCheck(payload: unknown): CheckEvent | null {
  const { check_run: check, repository } = payload as GithubPayload;
  if (!check?.id || !check.name || !check.head_sha || !repository?.full_name) return null;
  const status =
    check.status === 'completed'
      ? pipelineStatus(check.conclusion ?? undefined)
      : pipelineStatus(check.status);
  if (!status) return null;
  return {
    kind: 'check',
    repo: repository.full_name,
    pullRequestNumbers: (check.pull_requests ?? [])
      .map((pullRequest) => pullRequest.number)
      .filter((number): number is number => number != null),
    headSha: check.head_sha,
    externalId: String(check.id),
    appId: String(check.app?.id ?? 'unknown'),
    name: check.name,
    status,
    url: httpUrl(check.details_url ?? check.html_url),
  };
}

// A suite sums up every check run of one app on a commit. It is stored as a check named
// after the app only while no check run of that app on the commit is, so a repository
// that reports only suites still shows its result.
function parseGithubCheckSuite(payload: unknown): CheckEvent | null {
  const { check_suite: suite, repository } = payload as GithubPayload;
  if (!suite?.id || !suite.head_sha || !repository?.full_name) return null;
  const status =
    suite.status === 'completed'
      ? pipelineStatus(suite.conclusion ?? undefined)
      : pipelineStatus(suite.status);
  if (!status) return null;
  return {
    kind: 'check',
    repo: repository.full_name,
    pullRequestNumbers: (suite.pull_requests ?? [])
      .map((pullRequest) => pullRequest.number)
      .filter((number): number is number => number != null),
    headSha: suite.head_sha,
    externalId: String(suite.id),
    appId: `suite:${suite.app?.id ?? 'unknown'}`,
    name: suite.app?.name ?? 'Check suite',
    status,
    url: null,
  };
}

function parseGithubStatus(payload: unknown): CheckEvent | null {
  const { id, sha, state, context, target_url: url, repository } = payload as GithubPayload;
  const status = pipelineStatus(state);
  if (!id || !sha || !context || !status || !repository?.full_name) return null;
  return {
    kind: 'check',
    repo: repository.full_name,
    pullRequestNumbers: [],
    headSha: sha,
    externalId: String(id),
    appId: 'status',
    name: context,
    status,
    url: httpUrl(url ?? undefined),
  };
}

const REVIEW_STATES: ReviewState[] = ['approved', 'changes_requested', 'commented', 'dismissed'];

// GitHub writes the state in lower case in a webhook and in upper case in its API answers.
function parseGithubReview(payload: unknown): ReviewEvent | null {
  const { action, review, pull_request: pr, repository } = payload as GithubPayload;
  if (!['submitted', 'edited', 'dismissed'].includes(action ?? '')) return null;
  const value = action === 'dismissed' ? 'dismissed' : review?.state?.toLowerCase();
  const state = REVIEW_STATES.find((item) => item === value);
  const reviewer = review?.user?.login;
  if (!state || !reviewer || !pr?.number || !repository?.full_name) return null;
  return {
    kind: 'review',
    repo: repository.full_name,
    pullRequestNumber: pr.number,
    reviewer,
    state,
  };
}

function parseGithubBranch(payload: unknown, headers: DeliveryHeaders): BranchEvent | null {
  const value = payload as GithubPayload;
  const event = headers['x-github-event'] ?? headers['x-gitea-event'] ?? headers['x-forgejo-event'];
  if (!['create', 'delete'].includes(event ?? '') || value.ref_type !== 'branch') return null;
  if (!value.ref || !value.repository?.full_name) return null;
  const base = httpUrl(value.repository.html_url);
  // Gitea and Forgejo serve a branch under /src/branch/; Forgejo has no /tree/ route.
  const branchPath = gitea.matches(headers) ? 'src/branch' : 'tree';
  return {
    kind: 'branch',
    action: event === 'delete' ? 'deleted' : 'created',
    repo: value.repository.full_name,
    branch: value.ref,
    url: base ? `${base}/${branchPath}/${refPath(value.ref)}` : null,
    headSha: event === 'delete' ? null : (value.sha ?? null),
    defaultBranch: value.repository.default_branch ?? value.master_branch ?? null,
  };
}

function parseGithubPayload(payload: unknown, headers: DeliveryHeaders): GitEvent | null {
  const event = headers['x-github-event'] ?? headers['x-gitea-event'] ?? headers['x-forgejo-event'];
  if (event === 'check_run') return parseGithubCheck(payload);
  if (event === 'check_suite') return parseGithubCheckSuite(payload);
  if (event === 'status') return parseGithubStatus(payload);
  if (event === 'pull_request_review') return parseGithubReview(payload);
  if (event === 'create' || event === 'delete') return parseGithubBranch(payload, headers);
  if (event === 'push') return parseGithubPush(payload);
  if (event === 'issues') return parseGithubIssue(payload);
  if (event === 'issue_comment') return parseGithubIssueComment(payload);
  return parseGithubPullRequest(payload);
}

const github: GitProvider = {
  key: () => 'github',
  label: () => 'GitHub',
  matches: (h) => h['x-github-event'] != null,
  verify: (secret, body, h) => hmacValid(secret, body, h['x-hub-signature-256']),
  deliveryId: (h) => h['x-github-delivery'],
  repo: githubRepo,
  parse: parseGithubPayload,
};

// Gitea and Forgejo send GitHub-shaped payloads under their own headers, plus
// GitHub's for compatibility — so this is matched before the GitHub adapter. Both
// repeat the same digest under every signature header they know, and a Forgejo
// delivery carries X-Gitea-Event too, so either header can be the one that arrives.
const gitea: GitProvider = {
  key: (h) => (h['x-forgejo-event'] != null ? 'forgejo' : 'gitea'),
  label: (h) => (h['x-forgejo-event'] != null ? 'Forgejo' : 'Gitea'),
  matches: (h) => h['x-gitea-event'] != null || h['x-forgejo-event'] != null,
  verify: (secret, body, h) =>
    hmacValid(
      secret,
      body,
      h['x-forgejo-signature'] ?? h['x-gitea-signature'] ?? h['x-hub-signature-256'],
    ),
  deliveryId: (h) => h['x-forgejo-delivery'] ?? h['x-gitea-delivery'],
  repo: githubRepo,
  parse: parseGithubPayload,
};

interface GitlabPayload {
  before?: string;
  after?: string;
  ref?: string;
  checkout_sha?: string;
  object_kind?: string;
  object_attributes?: {
    iid?: number;
    title?: string;
    description?: string | null;
    url?: string;
    action?: string;
    status?: string;
    ref?: string;
    web_url?: string;
    id?: number;
    source_branch?: string;
    target_branch?: string;
    sha?: string;
    last_commit?: { id?: string };
    merge_commit_sha?: string | null;
    squash_commit_sha?: string | null;
    draft?: boolean;
    work_in_progress?: boolean;
    state?: string;
    confidential?: boolean;
    noteable_type?: string;
    note?: string;
  };
  project?: { path_with_namespace?: string; default_branch?: string; web_url?: string };
  merge_request?: { iid?: number; source_branch?: string };
  issue?: { iid?: number; confidential?: boolean };
  labels?: { title?: string }[];
  user?: { username?: string };
  changes?: {
    draft?: { previous?: boolean; current?: boolean };
    title?: unknown;
    description?: unknown;
    labels?: unknown;
  };
}

// A confidential issue is never synced: its project's members may be fewer than the
// members of the project it would be copied to.
function parseGitlabIssue(payload: GitlabPayload): IssueEvent | null {
  const { object_attributes: issue, project, labels, user, changes } = payload;
  if (!issue?.iid || !project?.path_with_namespace || issue.confidential) return null;
  let changed: IssueField[];
  if (issue.action === 'open') changed = ALL_ISSUE_FIELDS;
  else if (issue.action === 'close' || issue.action === 'reopen') changed = ['state'];
  else if (issue.action === 'update') {
    changed = [];
    if (changes?.title) changed.push('title');
    if (changes?.description) changed.push('body');
    if (changes?.labels) changed.push('labels');
  } else return null;
  return {
    kind: 'issue',
    action: issue.action === 'open' ? 'opened' : 'updated',
    repo: project.path_with_namespace,
    changed,
    number: issue.iid,
    title: issue.title ?? '',
    body: issue.description ?? '',
    url: httpUrl(issue.url),
    state: issue.state === 'closed' ? 'closed' : 'open',
    stateReason: issue.state === 'closed' ? 'completed' : null,
    labels: labelNames((labels ?? []).map((l) => l.title)),
    author: user?.username ?? null,
    assignees: [],
    sender: user?.username ?? null,
  };
}

// GitLab sends a note without an action before 16.x and with 'create' or 'update'
// after. It sends no event for a deleted note.
function parseGitlabNote(payload: GitlabPayload): IssueCommentEvent | null {
  const { object_attributes: note, project, issue, user } = payload;
  if (note?.noteable_type !== 'Issue' || !note.note || !issue?.iid || issue.confidential)
    return null;
  if (note.action != null && note.action !== 'create' && note.action !== 'update') return null;
  if (!project?.path_with_namespace) return null;
  return {
    kind: 'issue_comment',
    action: note.action === 'update' ? 'edited' : 'created',
    repo: project.path_with_namespace,
    number: issue.iid,
    commentId: note.id != null ? String(note.id) : null,
    body: note.note,
    author: user?.username ?? null,
    sender: user?.username ?? null,
  };
}

// An issue in the GitLab API answer, which differs from its webhook shape.
export function gitlabIssueSnapshot(value: unknown): IssueSnapshot | null {
  const issue = value as {
    iid?: number;
    title?: string;
    description?: string | null;
    web_url?: string;
    state?: string;
    labels?: string[];
    confidential?: boolean;
    author?: { username?: string };
  } | null;
  if (!issue?.iid || issue.confidential) return null;
  const closed = issue.state === 'closed';
  return {
    number: issue.iid,
    title: issue.title ?? '',
    body: issue.description ?? '',
    url: httpUrl(issue.web_url),
    state: closed ? 'closed' : 'open',
    stateReason: closed ? 'completed' : null,
    labels: labelNames(issue.labels ?? []),
    author: issue.author?.username ?? null,
    assignees: [],
  };
}

const gitlab: GitProvider = {
  key: () => 'gitlab',
  label: () => 'GitLab',
  matches: (h) => h['x-gitlab-event'] != null,
  // GitLab sends the secret token as-is instead of signing the body.
  verify: (secret, _body, h) => tokenValid(secret, h['x-gitlab-token']),
  // Idempotency-Key is the id GitLab keeps stable across retries. X-Gitlab-Event-UUID
  // is only a fallback for versions that predate it: events one webhook triggers in
  // turn share its value, so it cannot identify a delivery on its own.
  deliveryId: (h) => h['idempotency-key'] ?? h['x-gitlab-event-uuid'],
  repo: (payload) => (payload as GitlabPayload).project?.path_with_namespace,
  parse: (payload) => {
    const { object_kind: kind, object_attributes: mr, project, changes } = payload as GitlabPayload;
    if (!project?.path_with_namespace) return null;
    if (kind === 'push') {
      const push = payload as GitlabPayload;
      const branch = push.ref?.replace(/^refs\/heads\//, '');
      const zero = /^0+$/;
      const created = push.before != null && zero.test(push.before) && !zero.test(push.after ?? '');
      const deleted = push.after != null && zero.test(push.after);
      if (!branch || (!created && !deleted)) return null;
      return {
        kind: 'branch',
        action: deleted ? 'deleted' : 'created',
        repo: project.path_with_namespace,
        branch,
        url: project.web_url ? httpUrl(`${project.web_url}/-/tree/${refPath(branch)}`) : null,
        headSha: deleted ? null : (push.checkout_sha ?? push.after ?? null),
        defaultBranch: project.default_branch ?? null,
      };
    }
    if (kind === 'pipeline') {
      const pipeline = mr;
      const status = pipelineStatus(pipeline?.status);
      if (!status) return null;
      const pipelineUrl =
        pipeline?.url ??
        pipeline?.web_url ??
        (project.web_url && pipeline?.id
          ? `${project.web_url}/-/pipelines/${pipeline.id}`
          : undefined);
      return {
        kind: 'pipeline',
        repo: project.path_with_namespace,
        pullRequestNumber: (payload as GitlabPayload).merge_request?.iid ?? null,
        headSha: pipeline?.sha ?? null,
        status,
        url: httpUrl(pipelineUrl),
      };
    }
    if (kind === 'issue') return parseGitlabIssue(payload as GitlabPayload);
    if (kind === 'note') return parseGitlabNote(payload as GitlabPayload);
    if (kind !== 'merge_request' || !mr?.iid) return null;
    // Marking a draft merge request ready is one of the many edits GitLab reports
    // as "update"; only the changes diff says which one it was.
    const draftChange = mr.action === 'update' ? changes?.draft : undefined;
    const readied = draftChange?.previous === true && draftChange.current === false;
    const drafted = draftChange?.previous === false && draftChange.current === true;
    const opened = mr.action === 'open' || mr.action === 'reopen';
    const merged = mr.action === 'merge';
    const closed = mr.action === 'close';
    const updated = mr.action === 'update';
    if (!opened && !merged && !closed && !updated) return null;
    return {
      kind: 'pull_request',
      action: merged
        ? 'merged'
        : closed
          ? 'closed'
          : opened
            ? 'opened'
            : readied
              ? 'ready_for_review'
              : drafted
                ? 'converted_to_draft'
                : 'updated',
      number: mr.iid,
      title: mr.title ?? '',
      body: mr.description ?? '',
      url: httpUrl(mr.url),
      repo: project.path_with_namespace,
      sourceBranch: mr.source_branch ?? null,
      targetBranch: mr.target_branch ?? '',
      headSha:
        (merged ? (mr.merge_commit_sha ?? mr.squash_commit_sha) : null) ??
        mr.last_commit?.id ??
        null,
      defaultBranch: project.default_branch ?? null,
      draft: mr.draft === true || mr.work_in_progress === true,
      // The merge request hook names who made the change, not who opened it.
      author: null,
    };
  },
};

interface BitbucketPayload {
  branch?: {
    name?: string;
    target?: { hash?: string };
    links?: { html?: { href?: string } };
  };
  // Bitbucket documents branch lifecycle payloads using the same change shape
  // as a repository push. Some deliveries also expose the branch directly.
  push?: {
    changes?: {
      new?: {
        type?: string;
        name?: string;
        target?: { hash?: string };
        links?: { html?: { href?: string } };
      } | null;
      old?: {
        type?: string;
        name?: string;
        target?: { hash?: string };
        links?: { html?: { href?: string } };
      } | null;
    }[];
  };
  pullrequest?: {
    id?: number;
    title?: string;
    description?: string | null;
    draft?: boolean;
    author?: { display_name?: string; nickname?: string };
    destination?: { branch?: { name?: string } };
    source?: { branch?: { name?: string }; commit?: { hash?: string } };
    links?: { html?: { href?: string } };
  };
  repository?: { full_name?: string; mainbranch?: { name?: string } };
}

const bitbucket: GitProvider = {
  key: () => 'bitbucket',
  label: () => 'Bitbucket',
  matches: (h) => h['x-event-key'] != null,
  // Bitbucket signs the body with the webhook secret and sends the digest as
  // "sha256=<hex>" in X-Hub-Signature.
  verify: (secret, body, h) => hmacValid(secret, body, h['x-hub-signature']),
  deliveryId: (h) => h['x-request-uuid'] ?? h['x-request-id'],
  repo: (payload) => (payload as BitbucketPayload).repository?.full_name,
  parse: (payload, headers) => {
    const key = headers['x-event-key'];
    if (key === 'repo:branch_created' || key === 'repo:branch_deleted') {
      const value = payload as BitbucketPayload;
      const deleted = key === 'repo:branch_deleted';
      const change = value.push?.changes?.[0];
      const branch = value.branch ?? (deleted ? change?.old : change?.new);
      if (!branch?.name || !value.repository?.full_name) return null;
      return {
        kind: 'branch',
        action: deleted ? 'deleted' : 'created',
        repo: value.repository.full_name,
        branch: branch.name,
        url: httpUrl(branch.links?.html?.href),
        headSha: deleted ? null : (branch.target?.hash ?? null),
        defaultBranch: value.repository.mainbranch?.name ?? null,
      };
    }
    const opened = key === 'pullrequest:created';
    const merged = key === 'pullrequest:fulfilled';
    const closed = key === 'pullrequest:rejected';
    const updated = key === 'pullrequest:updated';
    if (!opened && !merged && !closed && !updated) return null;
    const { pullrequest: pr, repository } = payload as BitbucketPayload;
    if (!pr?.id || !repository?.full_name) return null;
    return {
      kind: 'pull_request',
      action: merged ? 'merged' : closed ? 'closed' : opened ? 'opened' : 'updated',
      number: pr.id,
      title: pr.title ?? '',
      body: pr.description ?? '',
      url: httpUrl(pr.links?.html?.href),
      repo: repository.full_name,
      sourceBranch: pr.source?.branch?.name ?? null,
      targetBranch: pr.destination?.branch?.name ?? '',
      headSha: pr.source?.commit?.hash ?? null,
      // Not part of the documented repository entity, so it is usually absent and
      // the merged-into-default-branch check is off for Bitbucket.
      defaultBranch: repository.mainbranch?.name ?? null,
      draft: pr.draft === true,
      author: pr.author?.nickname ?? pr.author?.display_name ?? null,
    };
  },
};

const PROVIDERS: GitProvider[] = [gitea, gitlab, bitbucket, github];

export function detectProvider(headers: DeliveryHeaders): GitProvider | null {
  return PROVIDERS.find((p) => p.matches(headers)) ?? null;
}
