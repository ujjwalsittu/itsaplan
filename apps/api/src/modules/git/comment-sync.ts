import {
  db,
  gitCommentLink,
  gitIssueLink,
  gitManagedRepository,
  gitProviderConnection,
  issue,
  issueActivity,
} from '@repo/db';
import { and, eq } from 'drizzle-orm';
import {
  createComment,
  deleteComment,
  updateComment,
  type ActivityActor,
} from '#modules/issues/activity';
import type { ProjectRow } from '#modules/projects/service';
import {
  createGithubIssueComment,
  deleteGithubIssueComment,
  updateGithubIssueComment,
} from './connections-provider';
import { providerCallArgs, providerCallColumns } from './connections-service';
import {
  authorName,
  clearSyncError,
  isFromRepository,
  isTokenOwner,
  linkedIssue,
  recordSyncError,
  syncActor,
  syncedRepository,
} from './issue-sync';
import type { GitProviderKey, IssueCommentEvent } from './providers';
import { gitIntegrationEnabled } from './service';
import { mappedUserIds } from './user-mapping';

// Comment sync between a linked repository issue and its issue, while the repository's
// comment sync is on. A comment written, edited or deleted in the repository does the
// same here. In 'two_way' mode on GitHub a comment written here is posted to the
// repository issue, and its edit and delete follow it there. The token posts as one
// user, so each posted comment starts with the name of its author here.

export type CommentChange = 'created' | 'edited' | 'deleted';

function withAuthor(name: string | null, body: string): string {
  return name ? `**${name}** wrote:\n\n${body}` : body;
}

// GitHub may send a body back with \r\n line ends.
const AUTHOR_LINE = /^\*\*([^\r\n]+?)\*\* wrote:\r?\n\r?\n/;

// A repository edit of a comment posted from here keeps the author line; it is not
// part of the comment here.
function withoutAuthor(name: string | null, body: string): string {
  const match = AUTHOR_LINE.exec(body);
  return name && match?.[1] === name ? body.slice(match[0].length) : body;
}

async function commentLink(linkId: number, providerCommentId: string) {
  const [row] = await db
    .select({
      activityId: gitCommentLink.activityId,
      postedHere: gitCommentLink.postedHere,
      actorName: issueActivity.actorName,
      body: issueActivity.body,
    })
    .from(gitCommentLink)
    .innerJoin(issueActivity, eq(gitCommentLink.activityId, issueActivity.id))
    .where(
      and(
        eq(gitCommentLink.linkId, linkId),
        eq(gitCommentLink.providerCommentId, providerCommentId),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function handleIssueComment(
  project: ProjectRow,
  providerKey: GitProviderKey,
  providerLabel: string,
  event: IssueCommentEvent,
): Promise<'comment' | 'ignored'> {
  const repository = await syncedRepository(project.id, providerKey, event.repo);
  if (!repository?.issueComments) return 'ignored';
  const link = await linkedIssue(repository, event.number);
  if (!link) return 'ignored';
  const linked = event.commentId == null ? null : await commentLink(link.id, event.commentId);
  // A comment posted from here starts with its author line. Its delivery can arrive
  // before its link is stored, so the token owner's comments with that line are skipped.
  const postedFromHere =
    providerKey === 'github' &&
    isTokenOwner(repository, event.sender) &&
    AUTHOR_LINE.test(event.body);
  if (event.action === 'created') {
    if (linked || postedFromHere) return 'ignored';
    const [userId] = await mappedUserIds(
      repository.connectionId,
      event.author ? [event.author] : [],
    );
    const comment = await createComment({
      issueId: link.issueId,
      body: event.body,
      ...(userId
        ? { actorUserId: userId }
        : { authorName: authorName(event.author, providerLabel) }),
      // A login in a repository comment names a repository user, not a member.
      mentions: false,
      fromRepository: true,
    });
    if (event.commentId != null)
      await db
        .insert(gitCommentLink)
        .values({ linkId: link.id, activityId: comment.id, providerCommentId: event.commentId })
        .onConflictDoNothing();
    return 'comment';
  }
  if (!linked) return 'ignored';
  const actor = syncActor(providerLabel);
  if (event.action === 'edited') {
    const body = linked.postedHere ? withoutAuthor(linked.actorName, event.body) : event.body;
    if (body === linked.body) return 'ignored';
    await updateComment(linked.activityId, body, actor, project.id);
  } else await deleteComment(linked.activityId, actor, project.id);
  return 'comment';
}

// The comment with the repository issue it is posted to, while it may be posted there.
async function commentSyncRow(commentId: number) {
  const [row] = await db
    .select({
      commentId: issueActivity.id,
      body: issueActivity.body,
      actorName: issueActivity.actorName,
      linkId: gitIssueLink.id,
      number: gitIssueLink.number,
      repositoryId: gitManagedRepository.id,
      projectId: gitManagedRepository.projectId,
      providerCommentId: gitCommentLink.providerCommentId,
      postedHere: gitCommentLink.postedHere,
      ...providerCallColumns,
    })
    .from(issueActivity)
    .innerJoin(issue, eq(issueActivity.issueId, issue.id))
    .innerJoin(gitIssueLink, eq(gitIssueLink.issueId, issue.id))
    .innerJoin(
      gitManagedRepository,
      and(
        eq(gitIssueLink.repositoryId, gitManagedRepository.id),
        eq(gitManagedRepository.projectId, issue.projectId),
      ),
    )
    .innerJoin(
      gitProviderConnection,
      eq(gitManagedRepository.connectionId, gitProviderConnection.id),
    )
    .leftJoin(gitCommentLink, eq(gitCommentLink.activityId, issueActivity.id))
    .where(
      and(
        eq(issueActivity.id, commentId),
        eq(issueActivity.kind, 'comment'),
        eq(gitManagedRepository.issueSync, 'two_way'),
        eq(gitManagedRepository.issueComments, true),
        eq(gitProviderConnection.provider, 'github'),
      ),
    )
    .limit(1);
  return row ?? null;
}

type CommentSyncRow = NonNullable<Awaited<ReturnType<typeof commentSyncRow>>>;

// Returns whether anything was sent.
async function sendComment(row: CommentSyncRow, change: CommentChange): Promise<boolean> {
  const call = providerCallArgs(row);
  const body = withAuthor(row.actorName, row.body ?? '');
  if (change === 'created') {
    if (row.providerCommentId != null) return false;
    const providerCommentId = await createGithubIssueComment(
      call.input,
      call.repository,
      row.number,
      body,
    );
    await db
      .insert(gitCommentLink)
      .values({
        linkId: row.linkId,
        activityId: row.commentId,
        providerCommentId,
        postedHere: true,
      })
      .onConflictDoNothing();
    return true;
  }
  if (row.providerCommentId == null || !row.postedHere) return false;
  if (change === 'edited')
    await updateGithubIssueComment(call.input, call.repository, row.providerCommentId, body);
  else await deleteGithubIssueComment(call.input, call.repository, row.providerCommentId);
  return true;
}

// Sends a comment written, edited or about to be deleted here to the repository issue.
// A change the sync made here is not sent back. The change here happens either way,
// so a failure is recorded on the repository, not thrown.
export async function pushComment(
  commentId: number,
  change: CommentChange,
  actor: ActivityActor,
): Promise<void> {
  if (isFromRepository(actor)) return;
  let row: CommentSyncRow | null = null;
  try {
    row = await commentSyncRow(commentId);
    if (!row || !(await gitIntegrationEnabled(row.projectId))) return;
    if (!(await sendComment(row, change))) return;
    await clearSyncError(row.repositoryId);
  } catch (error) {
    if (!row) console.error(`[git] could not sync comment ${commentId}:`, error);
    else await recordSyncError(row.repositoryId, `${row.fullName}#${row.number}`, error);
  }
}
