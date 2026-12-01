import { createHash } from 'node:crypto';
import {
  db,
  gitIssueLink,
  gitManagedRepository,
  gitProviderConnection,
  gitRepositoryLabel,
  issue,
  label,
} from '@repo/db';
import { and, asc, eq, inArray, isNull, lt, ne, sql } from 'drizzle-orm';
import { HttpError } from '#shared/lib';
import {
  createIssue,
  getIssue,
  setIssueLabels,
  updateIssue,
  type IssuePatch,
  type IssueRow,
} from '#modules/issues/service';
import type { ActivityActor } from '#modules/issues/activity';
import { getAssignmentEligibility } from '#modules/members/service';
import { getProjectById, type ProjectRow } from '#modules/projects/service';
import {
  PROVIDER_LABEL,
  createGithubIssue,
  createGithubLabel,
  getGithubIssue,
  listProviderLabels,
  listProviderOpenIssues,
  setProviderIssueState,
  updateGithubIssue,
  type GitProvider,
  type GithubIssuePatch,
} from './connections-provider';
import { providerCallArgs, providerCallColumns } from './connections-service';
import type { GitProviderKey, IssueEvent, IssueField, IssueSnapshot } from './providers';
import { columnStateTypes, firstColumnId, gitIntegrationEnabled } from './service';
import { mappedLogin, mappedLogins, mappedUserIds } from './user-mapping';

// Issue sync between a connected repository and its project. In both modes a new
// repository issue becomes an issue here, and moving that issue between an open and a
// closed state closes or reopens the repository issue. In 'two_way' mode a change of
// the repository issue (title, description, labels, state, assignees) also comes back
// here, and on GitHub a change of those fields here goes to the repository issue, and a
// new issue here opens one in the project's only two-way repository.
// A delivery that reports the fields as the sync last sent them is not read back, and a
// change the sync made here is not sent back.

const CLOSED_STATE_TYPES = ['completed', 'canceled'];

type IssueSyncMode = 'one_way' | 'two_way';

export interface SyncedRepository {
  id: number;
  projectId: number;
  issueSync: IssueSyncMode;
  issueColumnId: number | null;
  issueComments: boolean;
  createIssues: boolean;
  connectionId: number;
  accountLogin: string;
}

export interface LinkedRepositoryIssue {
  provider: GitProvider;
  repository: string;
  number: number;
  url: string | null;
  state: 'open' | 'closed';
}

const syncedColumns = {
  id: gitManagedRepository.id,
  projectId: gitManagedRepository.projectId,
  issueSync: gitManagedRepository.issueSync,
  issueColumnId: gitManagedRepository.issueColumnId,
  issueComments: gitManagedRepository.issueComments,
  createIssues: gitManagedRepository.createIssues,
  connectionId: gitManagedRepository.connectionId,
  accountLogin: gitProviderConnection.accountLogin,
};

function synced(
  row: Omit<SyncedRepository, 'issueSync'> & { issueSync: string },
): SyncedRepository {
  return { ...row, issueSync: row.issueSync === 'two_way' ? 'two_way' : 'one_way' };
}

// A Forgejo server labels its deliveries 'forgejo' even on a connection saved as Gitea.
function providerKeys(key: GitProviderKey): string[] {
  return key === 'gitea' || key === 'forgejo' ? ['gitea', 'forgejo'] : [key];
}

// The repository of the project a delivery came from, while its issue sync is on. A
// repository connected only by a webhook made by hand has no row and never syncs issues.
export async function syncedRepository(
  projectId: number,
  providerKey: GitProviderKey,
  repo: string,
): Promise<SyncedRepository | null> {
  const [row] = await db
    .select(syncedColumns)
    .from(gitManagedRepository)
    .innerJoin(
      gitProviderConnection,
      eq(gitManagedRepository.connectionId, gitProviderConnection.id),
    )
    .where(
      and(
        eq(gitManagedRepository.projectId, projectId),
        inArray(gitProviderConnection.provider, providerKeys(providerKey)),
        sql`lower(${gitManagedRepository.fullName}) = lower(${repo})`,
        ne(gitManagedRepository.issueSync, 'off'),
      ),
    )
    .limit(1);
  return row ? synced(row) : null;
}

export function authorName(author: string | null, providerLabel: string): string {
  return author ? `${author} (${providerLabel})` : providerLabel;
}

export function syncActor(name: string): ActivityActor {
  return { system: name, fromRepository: true };
}

export function isFromRepository(actor: ActivityActor): boolean {
  return actor != null && typeof actor === 'object' && actor.fromRepository === true;
}

export function isTokenOwner(repository: SyncedRepository, sender: string | null): boolean {
  return sender != null && sender.toLowerCase() === repository.accountLogin.toLowerCase();
}

async function assignableMembers(projectId: number, userIds: string[]): Promise<string[]> {
  const result: string[] = [];
  for (const userId of userIds)
    if ((await getAssignmentEligibility(projectId, userId)) === 'assignable') result.push(userId);
  return result;
}

// The assignee the repository issue's assignees stand for. Unmapped logins are ignored:
// an assignee here stays unless the repository unassigned the login mapped to them.
async function repositoryAssignee(
  repository: SyncedRepository,
  logins: string[],
  current: string | null,
): Promise<string | null> {
  const members = await assignableMembers(
    repository.projectId,
    await mappedUserIds(repository.connectionId, logins),
  );
  if (current && members.includes(current)) return current;
  if (members.length > 0) return members[0]!;
  if (current && (await mappedLogin(repository.connectionId, current)) != null) return null;
  return current;
}

async function intakeColumnId(repository: SyncedRepository): Promise<number> {
  const columnId = repository.issueColumnId ?? (await firstColumnId(repository.projectId));
  if (columnId == null) throw new HttpError(400, 'The project has no columns');
  return columnId;
}

interface MappedTargets {
  labelIds: number[];
  // The labels this repository maps, so a change keeps every other label of the issue.
  mappedLabelIds: Set<number>;
  // The type of the issue's first label, by name, that maps to one.
  typeId: number | null;
}

async function mappedTargets(repositoryId: number, labels: string[]): Promise<MappedTargets> {
  const rows = await db
    .select({
      externalName: gitRepositoryLabel.externalName,
      labelId: gitRepositoryLabel.labelId,
      typeId: gitRepositoryLabel.typeId,
    })
    .from(gitRepositoryLabel)
    .where(eq(gitRepositoryLabel.repositoryId, repositoryId))
    .orderBy(asc(gitRepositoryLabel.externalName));
  const present = rows.filter((row) => labels.includes(row.externalName));
  const ids = (list: typeof rows) =>
    list.flatMap((row) => (row.labelId == null ? [] : [row.labelId]));
  return {
    labelIds: [...new Set(ids(present))],
    mappedLabelIds: new Set(ids(rows)),
    typeId: present.find((row) => row.typeId != null)?.typeId ?? null,
  };
}

// A claim the process that made it never finished or released: it stopped in between.
const staleClaim = () => sql`now() - interval '10 minutes'`;

// Inserts the link before the issue exists, so two deliveries or imports of one
// repository issue cannot both create it. Returns null when it is already linked.
async function claimIssueLink(repositoryId: number, snapshot: IssueSnapshot) {
  const sameIssue = and(
    eq(gitIssueLink.repositoryId, repositoryId),
    eq(gitIssueLink.number, snapshot.number),
  );
  await db
    .delete(gitIssueLink)
    .where(and(sameIssue, isNull(gitIssueLink.issueId), lt(gitIssueLink.createdAt, staleClaim())));
  const [claim] = await db
    .insert(gitIssueLink)
    .values({ repositoryId, number: snapshot.number, url: snapshot.url, state: snapshot.state })
    .onConflictDoNothing()
    .returning({ id: gitIssueLink.id });
  return claim?.id ?? null;
}

const OPENED_LINK_WAIT = { attempts: 3, delayMs: 1000 };

async function hasIssueLink(repositoryId: number, number: number): Promise<boolean> {
  const [row] = await db
    .select({ id: gitIssueLink.id })
    .from(gitIssueLink)
    .where(and(eq(gitIssueLink.repositoryId, repositoryId), eq(gitIssueLink.number, number)))
    .limit(1);
  return row != null;
}

// openRepositoryIssue links the repository issue only after GitHub answers, and the
// delivery of its opening can arrive first. Such a delivery comes from the token owner
// while createIssues is on, so it waits a little for the link before it creates an issue.
async function awaitOwnOpening(repository: SyncedRepository, event: IssueEvent): Promise<boolean> {
  if (!repository.createIssues || repository.issueSync !== 'two_way') return false;
  if (!isTokenOwner(repository, event.sender)) return false;
  for (let attempt = 0; attempt < OPENED_LINK_WAIT.attempts; attempt++) {
    if (await hasIssueLink(repository.id, event.number)) return true;
    await Bun.sleep(OPENED_LINK_WAIT.delayMs);
  }
  return hasIssueLink(repository.id, event.number);
}

// Creates the issue a repository issue becomes. Returns false when it already has one.
// A full column still takes it: the repository sends the issue once and never retries.
async function createLinkedIssue(
  project: ProjectRow,
  repository: SyncedRepository,
  snapshot: IssueSnapshot,
  providerLabel: string,
  opts?: { skipStatusRuns?: boolean },
): Promise<boolean> {
  const claimId = await claimIssueLink(repository.id, snapshot);
  if (claimId == null) return false;
  try {
    const mapped = await mappedTargets(repository.id, snapshot.labels);
    const assignee = await repositoryAssignee(repository, snapshot.assignees, null);
    const created = await createIssue(
      project,
      {
        columnId: await intakeColumnId(repository),
        title: snapshot.title || `#${snapshot.number}`,
        description: snapshot.body,
        labelIds: mapped.labelIds,
        ...(mapped.typeId != null ? { typeId: mapped.typeId } : {}),
        ...(assignee ? { assigneeUserId: assignee } : {}),
      },
      syncActor(authorName(snapshot.author, providerLabel)),
      { skipWipLimit: true, skipStatusRuns: opts?.skipStatusRuns },
    );
    await db
      .update(gitIssueLink)
      .set({
        issueId: created.id,
        syncedHashes: fieldHashes(await localFields(repository, created.id)),
      })
      .where(eq(gitIssueLink.id, claimId));
    return true;
  } catch (error) {
    await db.delete(gitIssueLink).where(eq(gitIssueLink.id, claimId));
    throw error;
  }
}

// An issue moved to another project keeps its link but no longer syncs: that
// project's members may have no access to the repository.
export async function linkedIssue(repository: SyncedRepository, number: number) {
  const [link] = await db
    .select({
      id: gitIssueLink.id,
      issueId: issue.id,
      state: gitIssueLink.state,
      syncedHashes: gitIssueLink.syncedHashes,
    })
    .from(gitIssueLink)
    .innerJoin(issue, eq(gitIssueLink.issueId, issue.id))
    .where(
      and(
        eq(gitIssueLink.repositoryId, repository.id),
        eq(gitIssueLink.number, number),
        eq(issue.projectId, repository.projectId),
      ),
    )
    .limit(1);
  return link ?? null;
}

// Where an issue goes when the repository closes or reopens it; null keeps it in place.
async function stateTargetColumnId(
  repository: SyncedRepository,
  columnId: number,
  snapshot: IssueSnapshot,
): Promise<number | null> {
  const stateType = (await columnStateTypes([columnId])).get(columnId) ?? '';
  const closedHere = CLOSED_STATE_TYPES.includes(stateType);
  if (snapshot.state === 'open') return closedHere ? intakeColumnId(repository) : null;
  if (closedHere) return null;
  if (snapshot.stateReason === 'not_planned') {
    const canceled = await firstColumnId(repository.projectId, 'canceled');
    if (canceled != null) return canceled;
  }
  return firstColumnId(repository.projectId, 'completed');
}

// Labels mapped from this repository follow the repository issue; every other label
// of the issue stays.
async function applyLabels(
  repository: SyncedRepository,
  current: IssueRow,
  mapped: MappedTargets,
  actor: ActivityActor,
): Promise<void> {
  const next = [
    ...new Set([
      ...current.labelIds.filter((id) => !mapped.mappedLabelIds.has(id)),
      ...mapped.labelIds,
    ]),
  ];
  const unchanged =
    next.length === current.labelIds.length && next.every((id) => current.labelIds.includes(id));
  if (!unchanged) await setIssueLabels(repository.projectId, current.id, next, actor);
}

// GitHub sends back each change the sync made there. A delivery whose changed fields
// all match what the sync last sent, and whose state matches the link, is that echo.
// The sender is not checked: the token owner may also edit the issue on GitHub.
function isEcho(
  providerKey: GitProviderKey,
  link: NonNullable<Awaited<ReturnType<typeof linkedIssue>>>,
  event: IssueEvent,
): boolean {
  if (providerKey !== 'github' || !link.syncedHashes) return false;
  const incoming = incomingHashes(event);
  return event.changed.every((field) =>
    field === 'state'
      ? event.state === link.state
      : incoming[SYNCED_FIELD[field]] === link.syncedHashes![SYNCED_FIELD[field]],
  );
}

async function applyIssueChange(
  repository: SyncedRepository,
  providerKey: GitProviderKey,
  event: IssueEvent,
  providerLabel: string,
): Promise<boolean> {
  const link = await linkedIssue(repository, event.number);
  if (!link || isEcho(providerKey, link, event)) return false;
  // Stored before the move below, so the move does not send the state back.
  await db
    .update(gitIssueLink)
    .set({ state: event.state, url: event.url })
    .where(eq(gitIssueLink.id, link.id));
  const changed = new Set(event.changed);
  const current = await getIssue(link.issueId);
  if (!current || current.archivedAt) return false;
  const actor = syncActor(providerLabel);
  const patch: IssuePatch = {};
  if (changed.has('title') && event.title && event.title !== current.title)
    patch.title = event.title;
  if (changed.has('body') && event.body !== current.description) patch.description = event.body;
  if (changed.has('state')) {
    const columnId = await stateTargetColumnId(repository, current.columnId, event);
    if (columnId != null) patch.columnId = columnId;
  }
  const mapped = changed.has('labels') ? await mappedTargets(repository.id, event.labels) : null;
  // A removed label never clears the type: only a newly mapped one replaces it.
  if (mapped?.typeId != null && mapped.typeId !== current.typeId) patch.typeId = mapped.typeId;
  if (changed.has('assignees')) {
    const assignee = await repositoryAssignee(repository, event.assignees, current.assigneeUserId);
    if (assignee !== current.assigneeUserId) patch.assigneeUserId = assignee;
  }
  if (Object.keys(patch).length > 0)
    await updateIssue(current.id, patch, actor, { skipIfColumnFull: true });
  if (mapped) await applyLabels(repository, current, mapped, actor);
  // Last write wins for the fields the delivery changed: they now match the repository
  // issue. The other hashes stay, so a local change GitHub refused is still sent later.
  const local = fieldHashes(await localFields(repository, current.id));
  const changedHashes = Object.fromEntries(
    event.changed.flatMap((field) =>
      field === 'state' ? [] : [[SYNCED_FIELD[field], local[SYNCED_FIELD[field]]]],
    ),
  );
  await db
    .update(gitIssueLink)
    .set({ syncedHashes: link.syncedHashes ? { ...link.syncedHashes, ...changedHashes } : local })
    .where(eq(gitIssueLink.id, link.id));
  return true;
}

export async function handleIssueEvent(
  project: ProjectRow,
  providerKey: GitProviderKey,
  providerLabel: string,
  event: IssueEvent,
): Promise<'issue' | 'ignored'> {
  const repository = await syncedRepository(project.id, providerKey, event.repo);
  if (!repository) return 'ignored';
  if (event.action === 'opened') {
    if (await awaitOwnOpening(repository, event)) return 'ignored';
    await createLinkedIssue(project, repository, event, providerLabel);
    return 'issue';
  }
  if (repository.issueSync !== 'two_way') return 'ignored';
  return (await applyIssueChange(repository, providerKey, event, providerLabel))
    ? 'issue'
    : 'ignored';
}

// Creates an issue for each open issue on one page of the repository's issues. The
// caller walks the pages, so no request runs long; an issue already linked is skipped,
// so a page read twice creates nothing twice.
export async function importRepositoryIssues(
  projectId: number,
  repositoryId: number,
  page: number,
): Promise<{ created: number; skipped: number; nextPage: number | null }> {
  const [row] = await db
    .select({ ...syncedColumns, ...providerCallColumns })
    .from(gitManagedRepository)
    .innerJoin(
      gitProviderConnection,
      eq(gitManagedRepository.connectionId, gitProviderConnection.id),
    )
    .where(
      and(eq(gitManagedRepository.id, repositoryId), eq(gitManagedRepository.projectId, projectId)),
    )
    .limit(1);
  if (!row) throw new HttpError(404, 'Managed repository not found');
  if (row.issueSync === 'off') throw new HttpError(400, 'Issue sync is off for this repository');
  if (!(await gitIntegrationEnabled(projectId)))
    throw new HttpError(400, 'The repository integration is off');
  const project = await getProjectById(projectId);
  if (!project) throw new HttpError(404, 'Project not found');
  const call = providerCallArgs(row);
  const { issues, nextPage } = await listProviderOpenIssues(call.input, call.repository, page);
  const repository = synced(row);
  const providerLabel = PROVIDER_LABEL[call.input.provider];
  // One agent run per imported issue would start hundreds of runs at once.
  const options = { skipStatusRuns: true };
  let created = 0;
  for (const snapshot of issues) {
    if (await createLinkedIssue(project, repository, snapshot, providerLabel, options)) created++;
  }
  return { created, skipped: issues.length - created, nextPage };
}

interface LocalFields {
  title: string;
  body: string;
  state: 'open' | 'closed';
  stateType: string;
  // Repository label names: a mapped label by its repository name, any other by its own.
  labels: string[];
  // The login mapped to the assignee, or null.
  assignee: string | null;
}

async function localFields(
  repository: Pick<SyncedRepository, 'id' | 'connectionId'>,
  issueId: number,
): Promise<LocalFields> {
  const current = await getIssue(issueId);
  if (!current) throw new HttpError(404, 'Issue not found');
  const stateType = (await columnStateTypes([current.columnId])).get(current.columnId) ?? '';
  const labels = await repositoryLabelNames(repository.id, current.labelIds);
  return {
    title: current.title,
    body: current.description ?? '',
    state: CLOSED_STATE_TYPES.includes(stateType) ? 'closed' : 'open',
    stateType,
    labels,
    assignee: current.assigneeUserId
      ? await mappedLogin(repository.connectionId, current.assigneeUserId)
      : null,
  };
}

async function repositoryLabelNames(repositoryId: number, labelIds: number[]): Promise<string[]> {
  if (labelIds.length === 0) return [];
  const [names, mappings] = await Promise.all([
    db.select({ id: label.id, name: label.name }).from(label).where(inArray(label.id, labelIds)),
    db
      .select({
        labelId: gitRepositoryLabel.labelId,
        externalName: gitRepositoryLabel.externalName,
      })
      .from(gitRepositoryLabel)
      .where(
        and(
          eq(gitRepositoryLabel.repositoryId, repositoryId),
          inArray(gitRepositoryLabel.labelId, labelIds),
        ),
      )
      .orderBy(asc(gitRepositoryLabel.externalName)),
  ]);
  const external = new Map<number, string>();
  for (const row of mappings)
    if (row.labelId != null && !external.has(row.labelId))
      external.set(row.labelId, row.externalName);
  return [...new Set(names.map((row) => external.get(row.id) ?? row.name))].sort((a, b) =>
    a.localeCompare(b),
  );
}

export type SyncedField = 'title' | 'body' | 'labels' | 'assignee';

const SYNCED_FIELD: Record<Exclude<IssueField, 'state'>, SyncedField> = {
  title: 'title',
  body: 'body',
  labels: 'labels',
  assignees: 'assignee',
};

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 32);
}

function fieldHashes(
  fields: Pick<LocalFields, 'title' | 'body' | 'labels' | 'assignee'>,
): Record<SyncedField, string> {
  return {
    title: hash(fields.title),
    body: hash(fields.body),
    labels: hash(JSON.stringify(fields.labels)),
    assignee: hash(fields.assignee ?? ''),
  };
}

// The hashes of a repository issue as a delivery reports it, comparable with the ones
// the sync stored when it last sent the fields.
function incomingHashes(event: IssueEvent): Record<SyncedField, string> {
  return fieldHashes({
    title: event.title,
    body: event.body,
    labels: [...event.labels].sort((a, b) => a.localeCompare(b)),
    assignee: event.assignees.length === 1 ? event.assignees[0]! : event.assignees.join('\n'),
  });
}

// The guard of linkedIssue for the way back to the repository.
const sameProject = eq(issue.projectId, gitManagedRepository.projectId);

type PushRow = Awaited<ReturnType<typeof linkedRepositoryRow>> | null;

async function linkedRepositoryRow(issueId: number) {
  const [row] = await db
    .select({
      linkId: gitIssueLink.id,
      repositoryId: gitIssueLink.repositoryId,
      projectId: gitManagedRepository.projectId,
      connectionId: gitManagedRepository.connectionId,
      issueSync: gitManagedRepository.issueSync,
      number: gitIssueLink.number,
      state: gitIssueLink.state,
      syncedHashes: gitIssueLink.syncedHashes,
      ...providerCallColumns,
    })
    .from(gitIssueLink)
    .innerJoin(issue, eq(gitIssueLink.issueId, issue.id))
    .innerJoin(gitManagedRepository, eq(gitIssueLink.repositoryId, gitManagedRepository.id))
    .innerJoin(
      gitProviderConnection,
      eq(gitManagedRepository.connectionId, gitProviderConnection.id),
    )
    .where(
      and(
        eq(gitIssueLink.issueId, issueId),
        ne(gitManagedRepository.issueSync, 'off'),
        sameProject,
      ),
    )
    .limit(1);
  return row ?? null;
}

// The labels the repository issue gets: the issue's labels, plus the repository's own
// labels that stand for nothing in the project. Labels the repository lacks are created.
async function nextGithubLabels(
  row: NonNullable<PushRow>,
  call: ReturnType<typeof providerCallArgs>,
  wanted: string[],
): Promise<string[]> {
  const [present, repositoryLabels, projectLabels, mappings] = await Promise.all([
    getGithubIssue(call.input, call.repository, row.number).then((item) => item.labels),
    listProviderLabels(call.input, call.repository),
    db.select({ name: label.name }).from(label).where(eq(label.projectId, row.projectId)),
    db
      .select({ name: gitRepositoryLabel.externalName })
      .from(gitRepositoryLabel)
      .where(eq(gitRepositoryLabel.repositoryId, row.repositoryId)),
  ]);
  await createMissingGithubLabels(call, repositoryLabels, wanted);
  const ours = new Set([...projectLabels, ...mappings].map((item) => item.name.toLowerCase()));
  return [...new Set([...present.filter((name) => !ours.has(name.toLowerCase())), ...wanted])];
}

async function createMissingGithubLabels(
  call: ReturnType<typeof providerCallArgs>,
  repositoryLabels: { name: string }[],
  wanted: string[],
): Promise<void> {
  const known = new Set(repositoryLabels.map((item) => item.name.toLowerCase()));
  for (const name of wanted)
    if (!known.has(name.toLowerCase())) await createGithubLabel(call.input, call.repository, name);
}

// The assignees the repository issue gets: the login mapped to the assignee here, plus
// its assignees that no member is mapped to.
async function nextGithubAssignees(
  row: NonNullable<PushRow>,
  call: ReturnType<typeof providerCallArgs>,
  wanted: string | null,
): Promise<string[]> {
  const [present, mapped] = await Promise.all([
    getGithubIssue(call.input, call.repository, row.number),
    mappedLogins(row.connectionId),
  ]);
  const ours = new Set(mapped.map((login) => login.toLowerCase()));
  const kept = present.assignees.filter((login) => !ours.has(login.toLowerCase()));
  return [...new Set([...kept, ...(wanted ? [wanted] : [])])];
}

// Returns whether anything was sent.
async function sendChanges(
  row: NonNullable<PushRow>,
  issueId: number,
  changed: SyncedField[],
): Promise<boolean> {
  const repository = { id: row.repositoryId, connectionId: row.connectionId };
  const fields = await localFields(repository, issueId);
  const call = providerCallArgs(row);
  const reason = fields.stateType === 'canceled' ? 'not_planned' : 'completed';
  if (row.issueSync !== 'two_way' || call.input.provider !== 'github') {
    if (row.state === fields.state) return false;
    await setProviderIssueState(call.input, call.repository, row.number, fields.state, reason);
    await db
      .update(gitIssueLink)
      .set({ state: fields.state })
      .where(eq(gitIssueLink.id, row.linkId));
    return true;
  }
  const hashes = fieldHashes(fields);
  // A link from before field sync, or from one-way mode, has no hashes. Its fields are
  // taken as in sync except the ones this change made, so the repository issue keeps its
  // assignees and text until they change here.
  const seeded = row.syncedHashes
    ? {}
    : Object.fromEntries(
        Object.entries(hashes).filter(([field]) => !changed.includes(field as SyncedField)),
      );
  const previous: Partial<Record<SyncedField, string>> = { ...seeded, ...row.syncedHashes };
  const differs = (field: SyncedField) => hashes[field] !== previous[field];
  const patch: GithubIssuePatch = {};
  if (differs('title')) patch.title = fields.title;
  if (differs('body')) patch.body = fields.body;
  if (row.state !== fields.state) {
    patch.state = fields.state;
    if (fields.state === 'closed') patch.state_reason = reason;
  }
  if (differs('labels')) patch.labels = await nextGithubLabels(row, call, fields.labels);
  if (differs('assignee')) patch.assignees = await nextGithubAssignees(row, call, fields.assignee);
  if (Object.keys(patch).length === 0) {
    if (!row.syncedHashes)
      await db
        .update(gitIssueLink)
        .set({ syncedHashes: hashes })
        .where(eq(gitIssueLink.id, row.linkId));
    return false;
  }
  await updateGithubIssue(call.input, call.repository, row.number, patch);
  await db
    .update(gitIssueLink)
    .set({ state: fields.state, syncedHashes: hashes })
    .where(eq(gitIssueLink.id, row.linkId));
  return true;
}

// Sends a change of an issue to its linked repository issue: the open or closed state
// in both modes, and in 'two_way' mode on GitHub also the title, description, labels
// and assignee. A change the sync made here is not sent back. `changed` names the fields
// this change made, for a link that has no hashes yet. The change here has already
// happened, so a failure is recorded on the repository, not thrown.
export async function pushLinkedIssue(
  issueId: number,
  actor: ActivityActor,
  changed: SyncedField[] = [],
): Promise<void> {
  if (isFromRepository(actor)) return;
  let row: PushRow = null;
  try {
    row = await linkedRepositoryRow(issueId);
    if (!row || !(await gitIntegrationEnabled(row.projectId))) return;
    if (!(await sendChanges(row, issueId, changed))) return;
    await clearSyncError(row.repositoryId);
  } catch (error) {
    if (!row) console.error(`[git] could not sync issue ${issueId}:`, error);
    else await recordSyncError(row.repositoryId, `${row.fullName}#${row.number}`, error);
  }
}

// The repository a new issue of the project opens an issue in: the project's only
// 'two_way' repository, while it is on GitHub and its createIssues setting is on.
async function issueOpeningRepository(projectId: number) {
  const rows = await db
    .select({
      id: gitManagedRepository.id,
      connectionId: gitManagedRepository.connectionId,
      createIssues: gitManagedRepository.createIssues,
      ...providerCallColumns,
    })
    .from(gitManagedRepository)
    .innerJoin(
      gitProviderConnection,
      eq(gitManagedRepository.connectionId, gitProviderConnection.id),
    )
    .where(
      and(
        eq(gitManagedRepository.projectId, projectId),
        eq(gitManagedRepository.issueSync, 'two_way'),
      ),
    )
    .limit(2);
  const [row] = rows;
  return rows.length === 1 && row!.provider === 'github' && row!.createIssues ? row! : null;
}

// Opens a repository issue for an issue just created here and links the two. An issue
// the sync created is skipped: it already has one. The issue exists either way, so a
// failure is recorded on the repository, not thrown.
export async function openRepositoryIssue(issueId: number, actor: ActivityActor): Promise<void> {
  if (isFromRepository(actor)) return;
  let row: Awaited<ReturnType<typeof issueOpeningRepository>> = null;
  try {
    const current = await getIssue(issueId);
    if (!current) return;
    row = await issueOpeningRepository(current.projectId);
    if (!row || !(await gitIntegrationEnabled(current.projectId))) return;
    const repository = row;
    const fields = await localFields(repository, issueId);
    const call = providerCallArgs(repository);
    await createMissingGithubLabels(
      call,
      await listProviderLabels(call.input, call.repository),
      fields.labels,
    );
    // No transaction spans the GitHub call. The delivery of this opening waits for the
    // link in awaitOwnOpening.
    const created = await createGithubIssue(call.input, call.repository, {
      title: fields.title,
      body: fields.body,
      labels: fields.labels,
      assignees: fields.assignee ? [fields.assignee] : [],
    });
    await db.insert(gitIssueLink).values({
      repositoryId: repository.id,
      number: created.number,
      issueId,
      url: created.url,
      state: 'open',
      syncedHashes: fieldHashes(fields),
    });
    await clearSyncError(repository.id);
  } catch (error) {
    if (!row) console.error(`[git] could not open a repository issue for ${issueId}:`, error);
    else await recordSyncError(row.id, row.fullName, error);
    return;
  }
  // A repository issue opens open: an issue created in a closed column closes it.
  await pushLinkedIssue(issueId, actor);
}

// A webhook error stays until the webhook is fixed.
export async function clearSyncError(repositoryId: number): Promise<void> {
  await db
    .update(gitManagedRepository)
    .set({ lastError: null })
    .where(
      and(eq(gitManagedRepository.id, repositoryId), eq(gitManagedRepository.status, 'connected')),
    );
}

// Shown on the repository in the settings, where a missing token permission is fixed.
export async function recordSyncError(
  repositoryId: number,
  place: string,
  error: unknown,
): Promise<void> {
  const message = error instanceof Error ? error.message : 'Sync failed';
  await db
    .update(gitManagedRepository)
    .set({ lastError: `${place}: ${message}`, updatedAt: new Date() })
    .where(eq(gitManagedRepository.id, repositoryId))
    .catch(() => null);
  console.error(`[git] could not update ${place}:`, error);
}

export async function getLinkedRepositoryIssue(
  issueId: number,
): Promise<LinkedRepositoryIssue | null> {
  const [row] = await db
    .select({
      provider: gitProviderConnection.provider,
      repository: gitManagedRepository.fullName,
      number: gitIssueLink.number,
      url: gitIssueLink.url,
      state: gitIssueLink.state,
    })
    .from(gitIssueLink)
    .innerJoin(issue, eq(gitIssueLink.issueId, issue.id))
    .innerJoin(gitManagedRepository, eq(gitIssueLink.repositoryId, gitManagedRepository.id))
    .innerJoin(
      gitProviderConnection,
      eq(gitManagedRepository.connectionId, gitProviderConnection.id),
    )
    .where(and(eq(gitIssueLink.issueId, issueId), sameProject))
    .limit(1);
  if (!row) return null;
  return {
    ...row,
    provider: row.provider as GitProvider,
    state: row.state === 'closed' ? 'closed' : 'open',
  };
}
