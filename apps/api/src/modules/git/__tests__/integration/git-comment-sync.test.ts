import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { resetDb } from '#tests/helpers/db';
import {
  addMember,
  boardIssues,
  deliver,
  fakeGithub,
  githubIssue,
  issueEvent,
  mapLogin,
  opened,
  repository,
  setup,
  type Setup,
} from '../github-fake';

function commentEvent(
  action: 'created' | 'edited' | 'deleted',
  id: number,
  body: string,
  login = 'reviewer',
) {
  return {
    action,
    issue: githubIssue(opened),
    comment: { id, body, user: { login } },
    repository: { full_name: 'acme/site' },
    sender: { login },
  };
}

async function linkedIssueId(s: Setup) {
  await deliver(s, 'issues', issueEvent('opened', opened));
  const [created] = await boardIssues(s.asOwner);
  return created!.id;
}

async function feedComments(s: Setup, issueId: number) {
  const feed = (await s.asOwner.issues({ issueId }).feed.get({ query: {} })).data!;
  return feed.items.filter((item) => item.kind === 'comment');
}

describe('Repository comment sync', () => {
  const environment = { ...process.env };
  let fake: ReturnType<typeof fakeGithub>;

  beforeEach(async () => {
    await resetDb();
    process.env.NODE_ENV = 'development';
    fake = fakeGithub();
  });

  afterEach(() => {
    fake.stop();
    process.env.NODE_ENV = environment.NODE_ENV;
  });

  it('copies a repository comment, its edit and its delete', async () => {
    const s = await setup(fake);
    await repository(s).patch({ issueSync: 'one_way', issueComments: true });
    const issueId = await linkedIssueId(s);

    expect(await deliver(s, 'issue_comment', commentEvent('created', 1, 'First'))).toMatchObject({
      handled: 'comment',
    });
    // A delivery that arrives twice adds the comment once.
    await deliver(s, 'issue_comment', commentEvent('created', 1, 'First'));
    expect(await feedComments(s, issueId)).toMatchObject([
      { body: 'First', actorName: 'reviewer (GitHub)', actorUserId: null },
    ]);

    expect(await deliver(s, 'issue_comment', commentEvent('edited', 1, 'Fixed'))).toMatchObject({
      handled: 'comment',
    });
    expect(await feedComments(s, issueId)).toMatchObject([{ body: 'Fixed' }]);
    const feed = (await s.asOwner.issues({ issueId }).feed.get({ query: {} })).data!;
    expect(feed.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ action: 'comment_edited', actorName: 'GitHub' }),
      ]),
    );

    expect(
      await deliver(s, 'issue_comment', commentEvent('edited', 2, 'Never copied')),
    ).toMatchObject({ handled: 'ignored' });
    expect(await deliver(s, 'issue_comment', commentEvent('deleted', 1, 'Fixed'))).toMatchObject({
      handled: 'comment',
    });
    expect(await feedComments(s, issueId)).toEqual([]);
    expect(fake.comments).toEqual([]);
  });

  it('writes a repository comment as the member its author is mapped to', async () => {
    const s = await setup(fake);
    const member = await addMember(s);
    await mapLogin(s, 'Reviewer', member.userId);
    await repository(s).patch({ issueSync: 'two_way', issueComments: true });
    const issueId = await linkedIssueId(s);

    await deliver(s, 'issue_comment', commentEvent('created', 1, 'Mapped'));

    expect(await feedComments(s, issueId)).toMatchObject([
      { body: 'Mapped', actorUserId: member.userId, actorName: 'Member' },
    ]);
    // Written by the repository: not posted back.
    expect(fake.comments).toEqual([]);
  });

  it('posts, edits and deletes a two-way comment on GitHub under its author name', async () => {
    const s = await setup(fake);
    await repository(s).patch({ issueSync: 'two_way', issueComments: true });
    const issueId = await linkedIssueId(s);

    const posted = await s.asOwner.issues({ issueId }).comments.post({ body: 'From the board' });
    expect(posted.status).toBe(201);
    expect(fake.comments).toEqual([
      { method: 'POST', number: 7, id: 5000, body: '**Owner** wrote:\n\nFrom the board' },
    ]);
    const commentId = posted.data!.id;

    await s.asOwner.comments({ commentId }).patch({ body: 'Edited' });
    expect(fake.comments.at(-1)).toEqual({
      method: 'PATCH',
      id: 5000,
      body: '**Owner** wrote:\n\nEdited',
    });

    // GitHub sends each write back with the token's own login: none of them is copied.
    const echo = (action: 'created' | 'edited' | 'deleted') =>
      deliver(s, 'issue_comment', commentEvent(action, 5000, '**Owner** wrote:\n\nEdited', 'octo'));
    expect(await echo('created')).toMatchObject({ handled: 'ignored' });
    expect(await echo('edited')).toMatchObject({ handled: 'ignored' });
    expect(await feedComments(s, issueId)).toMatchObject([{ body: 'Edited' }]);
    // The delivery of a new posted comment can arrive before its link is stored.
    const early = commentEvent('created', 5999, '**Owner** wrote:\r\n\r\nNot linked yet', 'octo');
    expect(await deliver(s, 'issue_comment', early)).toMatchObject({ handled: 'ignored' });
    const feed = (await s.asOwner.issues({ issueId }).feed.get({ query: {} })).data!;
    expect(feed.items.filter((item) => item.action === 'comment_edited')).toHaveLength(1);

    // Someone else edits the posted comment on GitHub: the author line is not copied.
    await deliver(
      s,
      'issue_comment',
      commentEvent('edited', 5000, '**Owner** wrote:\n\nTypo fixed', 'maintainer'),
    );
    expect(await feedComments(s, issueId)).toMatchObject([{ body: 'Typo fixed' }]);
    // GitHub may send the body back with \r\n line ends.
    await deliver(
      s,
      'issue_comment',
      commentEvent('edited', 5000, '**Owner** wrote:\r\n\r\nCRLF edit', 'maintainer'),
    );
    expect(await feedComments(s, issueId)).toMatchObject([{ body: 'CRLF edit' }]);
    expect(fake.comments).toHaveLength(2);

    expect((await s.asOwner.comments({ commentId }).delete()).status).toBe(204);
    expect(fake.comments.at(-1)).toEqual({ method: 'DELETE', id: 5000 });
    expect(await echo('deleted')).toMatchObject({ handled: 'ignored' });
  });

  it('leaves a repository comment alone on GitHub when it changes here', async () => {
    const s = await setup(fake);
    await repository(s).patch({ issueSync: 'two_way', issueComments: true });
    const issueId = await linkedIssueId(s);
    await deliver(s, 'issue_comment', commentEvent('created', 1, 'Theirs'));
    const [comment] = await feedComments(s, issueId);

    await s.asOwner.comments({ commentId: comment!.id }).patch({ body: 'Changed here' });
    await s.asOwner.comments({ commentId: comment!.id }).delete();

    expect(fake.comments).toEqual([]);
  });

  it('posts nothing in one-way mode or while comment sync is off', async () => {
    const s = await setup(fake);
    await repository(s).patch({ issueSync: 'one_way', issueComments: true });
    const issueId = await linkedIssueId(s);
    await s.asOwner.issues({ issueId }).comments.post({ body: 'One-way' });

    await repository(s).patch({ issueSync: 'two_way', issueComments: false });
    const posted = await s.asOwner.issues({ issueId }).comments.post({ body: 'Off' });
    await s.asOwner.comments({ commentId: posted.data!.id }).patch({ body: 'Still off' });

    expect(fake.comments).toEqual([]);
    expect(
      await deliver(s, 'issue_comment', commentEvent('created', 1, 'Not copied')),
    ).toMatchObject({ handled: 'ignored' });
  });

  it('keeps the comment here when GitHub refuses it', async () => {
    const s = await setup(fake);
    await repository(s).patch({ issueSync: 'two_way', issueComments: true });
    const issueId = await linkedIssueId(s);
    fake.control.refuseIssueWrites = true;

    const posted = await s.asOwner.issues({ issueId }).comments.post({ body: 'Kept' });

    expect(posted.status).toBe(201);
    expect(await feedComments(s, issueId)).toMatchObject([{ body: 'Kept' }]);
    const connections = await s.asOwner
      .projects({ projectKey: 'MKT' })
      .settings.git.connections.get();
    expect(connections.data![0]!.repositories[0]!.lastError).toContain('acme/site#7');
  });
});
