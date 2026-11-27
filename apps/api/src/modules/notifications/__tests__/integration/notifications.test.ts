import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { db, notificationDelivery } from '@repo/db';
import { asc, eq } from 'drizzle-orm';
import { authedApi, type Api, createProject } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';

// Notifications are fanned out when an issue changes and read back through the
// session user's inbox. The actor is never notified about their own action, and
// only project members receive notifications. New members join through invites, so
// a second member is added by creating and accepting an invite.

interface Member {
  api: Api;
  userId: string;
  username: string;
  email: string;
}

async function setup() {
  const u = await signUpTestUser();
  const api = authedApi(u.cookie);
  await createProject(api, { key: 'MKT', name: 'Marketing' });
  const view = await api.projects({ projectKey: 'MKT' }).get();
  const columns = view.data!.columns;
  const done = columns.find((c) => c.stateType === 'completed') ?? columns[columns.length - 1];
  return {
    owner: { api, userId: u.userId, username: u.username, email: u.email },
    project: view.data!.project,
    columnId: columns[0].id,
    doneColumnId: done.id,
  };
}

async function addMember(owner: Member): Promise<Member> {
  const u = await signUpTestUser();
  const invite = await owner.api
    .projects({ projectKey: 'MKT' })
    .invites.post({ email: u.email, role: 'member' });
  const api = authedApi(u.cookie);
  await api.invites({ token: invite.data!.token }).accept.post();
  return { api, userId: u.userId, username: u.username, email: u.email };
}

function createIssue(client: Api, columnId: number, patch: Record<string, unknown> = {}) {
  return client.projects({ projectKey: 'MKT' }).issues.post({ columnId, title: 'Task', ...patch });
}

describe('notifications', () => {
  it('bulk read and delete keep notifications outside the active type filter', async () => {
    const { owner, columnId, doneColumnId } = await setup();
    const member = await addMember(owner);
    const issue = (await createIssue(owner.api, columnId, { assigneeUserId: member.userId })).data!;
    const client = owner.api.issues({ issueId: issue.id });
    await client.comments.post({ body: 'Please review' } as never);
    await client.patch({ description: `@${member.username} review this` });
    await client.patch({ columnId: doneColumnId });

    const before = (await member.api.notifications.get({ query: {} })).data!.items;
    expect(before.map((item) => item.type).sort()).toEqual([
      'assigned',
      'commented',
      'mentioned',
      'state_changed',
    ]);
    const read = await member.api.notifications['read-all'].post({
      types: ['state_changed'],
      includeSnoozed: false,
    });
    expect(read.status).toBe(200);
    expect(read.data!.count).toBe(1);
    const afterRead = (await member.api.notifications.get({ query: {} })).data!.items;
    expect(afterRead.filter((item) => item.readAt != null).map((item) => item.type)).toEqual([
      'state_changed',
    ]);
    expect((await member.api.notifications['read-all'].post()).data!.count).toBe(3);
    const deleted = await member.api.notifications.delete(undefined, {
      query: { scope: 'read-completed', types: 'state_changed', includeSnoozed: 'false' },
    });
    expect(deleted.data!.count).toBe(1);
    const remaining = (await member.api.notifications.get({ query: {} })).data!.items;
    expect(remaining.map((item) => item.type).sort()).toEqual([
      'assigned',
      'commented',
      'mentioned',
    ]);
    expect(remaining.every((item) => item.readAt != null)).toBe(true);
  });

  it('completed deletes unread and read notifications, and leaves active issues alone', async () => {
    const { owner, columnId, doneColumnId } = await setup();
    const member = await addMember(owner);
    const active = (await createIssue(owner.api, columnId, { assigneeUserId: member.userId }))
      .data!;
    const completed = (
      await createIssue(owner.api, doneColumnId, { assigneeUserId: member.userId })
    ).data!;
    await owner.api.issues({ issueId: completed.id }).comments.post({ body: 'Done' } as never);

    const before = (await member.api.notifications.get({ query: {} })).data!.items;
    expect(before).toHaveLength(3);
    expect(
      before
        .filter((item) => item.issueId === completed.id)
        .map((item) => item.type)
        .sort(),
    ).toEqual(['assigned', 'commented']);
    expect(before.find((item) => item.issueId === active.id)!.type).toBe('assigned');
    expect(before.every((item) => item.readAt == null)).toBe(true);
    await member.api.notifications['read-all'].post({ types: ['commented'] });

    const assigned = await member.api.notifications.delete(undefined, {
      query: {
        scope: 'completed',
        types: 'assigned',
        includeRead: 'false',
        includeSnoozed: 'false',
      },
    });
    expect(assigned.data!.count).toBe(1);
    const afterAssigned = (await member.api.notifications.get({ query: {} })).data!.items;
    expect(afterAssigned.map((item) => item.issueId!).sort((a, b) => a - b)).toEqual(
      [active.id, completed.id].sort((a, b) => a - b),
    );
    expect(afterAssigned.find((item) => item.issueId === completed.id)!.readAt).not.toBeNull();
    expect(afterAssigned.find((item) => item.issueId === active.id)!.readAt).toBeNull();

    const all = await member.api.notifications.delete(undefined, {
      query: { scope: 'completed', includeRead: 'false', includeSnoozed: 'false' },
    });
    expect(all.data!.count).toBe(1);
    const remaining = (await member.api.notifications.get({ query: {} })).data!.items;
    expect(remaining).toHaveLength(1);
    expect(remaining[0].issueId).toBe(active.id);
    expect(remaining[0].readAt).toBeNull();
  });

  it('bulk actions respect actor and snooze filters', async () => {
    const { owner, columnId } = await setup();
    const member = await addMember(owner);
    const other = await addMember(owner);
    const issue = (await createIssue(owner.api, columnId, { assigneeUserId: member.userId })).data!;
    await other.api.issues({ issueId: issue.id }).comments.post({ body: 'Other actor' } as never);
    await owner.api.issues({ issueId: issue.id }).comments.post({ body: 'Owner actor' } as never);
    const items = (await member.api.notifications.get({ query: {} })).data!.items;
    const snoozed = items.find((item) => item.type === 'assigned')!;
    await member.api.notifications({ id: snoozed.id }).snooze.post({
      until: new Date(Date.now() + 86_400_000).toISOString(),
    });
    const read = await member.api.notifications['read-all'].post({
      from: owner.userId,
      includeSnoozed: false,
    });
    expect(read.data!.count).toBe(1);
    const deleted = await member.api.notifications.delete(undefined, {
      query: { scope: 'all', from: owner.userId, includeSnoozed: 'false' },
    });
    expect(deleted.data!.count).toBe(1);
    const remaining = (await member.api.notifications.get({ query: { includeSnoozed: 'true' } }))
      .data!.items;
    expect(remaining).toHaveLength(2);
    expect(remaining.every((item) => item.readAt == null)).toBe(true);
    expect(remaining.some((item) => item.id === snoozed.id)).toBe(true);
  });

  it('rejects an unknown bulk delete type without deleting notifications', async () => {
    const { owner, columnId } = await setup();
    const member = await addMember(owner);
    await createIssue(owner.api, columnId, { assigneeUserId: member.userId });
    const deleted = await member.api.notifications.delete(undefined, {
      query: { scope: 'all', types: 'unknown' },
    });
    expect(deleted.status).toBe(400);
    expect((await member.api.notifications.get({ query: {} })).data!.items).toHaveLength(1);
  });

  beforeEach(async () => {
    await resetDb();
  });

  it('notifies a member mentioned in the description', async () => {
    const { owner, columnId } = await setup();
    const member = await addMember(owner);
    const issue = (await createIssue(owner.api, columnId)).data!;

    await owner.api.issues({ issueId: issue.id }).patch({
      description: `@${member.username} please size this`,
    });

    const inbox = await member.api.notifications.get({ query: { types: 'mentioned' } });
    expect(inbox.data!.items).toHaveLength(1);
    expect(inbox.data!.items[0]).toMatchObject({
      type: 'mentioned',
      actorUserId: owner.userId,
      issueCommentId: null,
    });
  });

  it('lists action items with the types, includeRead and includeSnoozed filters', async () => {
    const { owner, columnId } = await setup();
    const member = await addMember(owner);
    const assigned = (await createIssue(owner.api, columnId, { assigneeUserId: member.userId }))
      .data!;
    const client = owner.api.issues({ issueId: assigned.id });
    await client.comments.post({ body: 'A comment' } as never);
    await client.patch({ description: `@${member.username} look` });
    const read = (await createIssue(owner.api, columnId, { assigneeUserId: member.userId })).data!;
    const snoozed = (await createIssue(owner.api, columnId, { assigneeUserId: member.userId }))
      .data!;
    await owner.api
      .issues({ issueId: assigned.id })
      .decisions.post({ askedUserId: member.userId, question: 'Ship it?' });
    const all = (await member.api.notifications.get({ query: {} })).data!.items;
    const byIssue = (id: number) => all.find((n) => n.issueId === id && n.type === 'assigned')!;
    await member.api.notifications({ id: byIssue(read.id).id }).read.post({ read: true });
    await member.api.notifications({ id: byIssue(snoozed.id).id }).snooze.post({
      until: new Date(Date.now() + 86_400_000).toISOString(),
    });

    const action = (
      await member.api.notifications.get({
        query: {
          types: 'mentioned,assigned,decision',
          includeRead: 'false',
          includeSnoozed: 'false',
        },
      })
    ).data!;
    expect(action.items.map((n) => n.type)).toEqual(['decision', 'mentioned', 'assigned']);
    expect(action.items.every((n) => n.issueId === assigned.id)).toBe(true);

    const mentions = await member.api.notifications.get({
      query: { types: 'mentioned', includeRead: 'false', includeSnoozed: 'false' },
    });
    expect(mentions.data!.items.map((n) => n.type)).toEqual(['mentioned']);
  });

  it('notifies a member mentioned in a markdown custom field', async () => {
    const { owner, columnId } = await setup();
    const member = await addMember(owner);
    const field = (
      await owner.api
        .projects({ projectKey: 'MKT' })
        ['custom-fields'].post({ name: 'Notes', fieldType: 'markdown' })
    ).data!;
    const issue = (await createIssue(owner.api, columnId)).data!;

    await owner.api
      .issues({ issueId: issue.id })
      .fields({ fieldId: field.id })
      .put({ value: `@${member.username} take the copy` });

    const inbox = await member.api.notifications.get({ query: { types: 'mentioned' } });
    expect(inbox.data!.items).toHaveLength(1);
  });

  it('does not notify again for a mention the description already carried', async () => {
    const { owner, columnId } = await setup();
    const member = await addMember(owner);
    const issue = (await createIssue(owner.api, columnId)).data!;
    const client = owner.api.issues({ issueId: issue.id });
    await client.patch({ description: `@${member.username} please size this` });

    await client.patch({ description: `@${member.username} please size this today` });

    const inbox = await member.api.notifications.get({ query: { types: 'mentioned' } });
    expect(inbox.data!.items).toHaveLength(1);
  });

  it('notifies the new assignee, not the actor', async () => {
    const { owner, columnId } = await setup();
    const member = await addMember(owner);

    await createIssue(owner.api, columnId, {
      title: 'Ship it',
      assigneeUserId: member.userId,
    });

    const inbox = await member.api.notifications.get({ query: {} });
    expect(inbox.status).toBe(200);
    expect(inbox.data!.items).toHaveLength(1);
    expect(inbox.data!.items[0]).toMatchObject({
      type: 'assigned',
      actorUserId: owner.userId,
      issueTitle: 'Ship it',
      projectKey: 'MKT',
      readAt: null,
    });

    // The actor is not notified about their own action.
    const ownerInbox = await owner.api.notifications.get({ query: {} });
    expect(ownerInbox.data!.items).toHaveLength(0);
  });

  it('notifies the member put into a member custom field', async () => {
    const { owner, columnId } = await setup();
    const member = await addMember(owner);
    const field = (
      await owner.api
        .projects({ projectKey: 'MKT' })
        ['custom-fields'].post({ name: 'Reviewer', fieldType: 'member', memberScope: 'humans' })
    ).data!;
    const issue = (await createIssue(owner.api, columnId, { title: 'Ship it' })).data!;

    await owner.api
      .issues({ issueId: issue.id })
      .fields({ fieldId: field.id })
      .put({ value: member.userId });

    const inbox = await member.api.notifications.get({ query: {} });
    expect(inbox.data!.items).toHaveLength(1);
    expect(inbox.data!.items[0]).toMatchObject({
      type: 'assigned',
      actorUserId: owner.userId,
      issueTitle: 'Ship it',
    });
  });

  it('notifies watchers on a comment', async () => {
    const { owner, columnId } = await setup();
    const member = await addMember(owner);

    // Owner creates the issue assigned to member, which subscribes both: the owner
    // as its author, the member through the assignment.
    const issue = await createIssue(owner.api, columnId, { assigneeUserId: member.userId });
    const issueId = issue.data!.id;

    // Member comments -> owner (a watcher) gets a 'commented' notification.
    await owner.api.issues({ issueId }).comments.post({ body: 'looking into it' } as never);
    const comment = (await member.api.issues({ issueId }).comments.post({ body: 'done' })).data!;

    const ownerInbox = await owner.api.notifications.get({ query: { types: 'commented' } });
    expect(ownerInbox.data!.items).toHaveLength(1);
    expect(ownerInbox.data!.items[0]).toMatchObject({
      type: 'commented',
      actorUserId: member.userId,
      issueCommentId: comment.id,
    });
  });

  it('keeps the notification of a deleted comment, pointing at the issue only', async () => {
    const { owner, columnId } = await setup();
    const member = await addMember(owner);
    const issue = (await createIssue(owner.api, columnId)).data!;
    const comment = (
      await owner.api
        .issues({ issueId: issue.id })
        .comments.post({ body: `@${member.username} look` })
    ).data!;

    await owner.api.comments({ commentId: comment.id }).delete();

    const inbox = await member.api.notifications.get({ query: {} });
    expect(inbox.data!.items).toHaveLength(1);
    expect(inbox.data!.items[0]).toMatchObject({
      type: 'mentioned',
      issueId: issue.id,
      issueCommentId: null,
    });
  });

  it('links the email about a comment to the comment, and about a description to the issue', async () => {
    const { owner, project, columnId } = await setup();
    const member = await addMember(owner);
    await owner.api.teams({ teamId: project.teamId })['notification-settings'].put({
      smtp: {
        enabled: true,
        host: 'smtp.example.com',
        port: 587,
        encryption: 'none',
        username: 'mailer@example.com',
        password: 'secret',
        timeout: null,
      },
    });
    const events = { assigned: true, mentioned: true, commented: true, state_changed: true };
    await member.api.projects({ projectKey: 'MKT' })['notification-preferences'].put({
      emailEvents: events,
      telegramEvents: events,
    });
    const issue = (await createIssue(owner.api, columnId)).data!;
    const client = owner.api.issues({ issueId: issue.id });
    const comment = (await client.comments.post({ body: `@${member.username} have a look` })).data!;
    await client.patch({ description: `@${member.username} size this` });

    // No route reads the outbox, and its rows are what the worker sends.
    const queued = await db
      .select({ payload: notificationDelivery.payload })
      .from(notificationDelivery)
      .orderBy(asc(notificationDelivery.id));
    const issueLink = `${process.env.APP_URL}/${project.teamRef}/issue/${issue.identifier}`;
    expect(queued.map((row) => row.payload.url)).toEqual([
      `${issueLink}#comment-${comment.id}`,
      issueLink,
    ]);
  });

  it('sends each recipient the email in their language, with what god changed', async () => {
    const { owner, project, columnId, doneColumnId } = await setup();
    const member = await addMember(owner);
    await owner.api.teams({ teamId: project.teamId })['notification-settings'].put({
      smtp: {
        enabled: true,
        host: 'smtp.example.com',
        port: 587,
        encryption: 'none',
        username: 'mailer@example.com',
        password: 'secret',
        timeout: null,
      },
    });
    const events = { assigned: true, mentioned: true, commented: true, state_changed: true };
    await member.api.projects({ projectKey: 'MKT' })['notification-preferences'].put({
      emailEvents: events,
      telegramEvents: events,
    });
    await member.api.account.preferences.patch({ locale: 'ru' });
    await owner.api.god['email-templates'].put({
      edits: {
        stateChanged: {
          ru: {
            subject: 'Статус {ref}: {to}',
            body: '**{title}** {from} → {to}',
            button: 'Открыть',
          },
        },
      },
      layout: null,
    });
    const issue = (
      await createIssue(owner.api, columnId, {
        title: '<b>Loud</b> title',
        assigneeUserId: member.userId,
      })
    ).data!;
    await db.delete(notificationDelivery);

    await owner.api.issues({ issueId: issue.id }).patch({ columnId: doneColumnId });

    const [queued] = await db
      .select({ payload: notificationDelivery.payload })
      .from(notificationDelivery);
    expect(queued!.payload.subject).toStartWith(`Статус ${issue.identifier}:`);
    expect(queued!.payload.text).toContain('<b>Loud</b> title');
    expect(queued!.payload.html).toContain('&lt;b&gt;Loud&lt;/b&gt; title');
    expect(queued!.payload.html).toContain('class="button"');
  });

  it('a status change notification names the states it moved between', async () => {
    const { owner, columnId, doneColumnId } = await setup();
    const member = await addMember(owner);
    const issue = await createIssue(owner.api, columnId, { assigneeUserId: member.userId });

    await owner.api.issues({ issueId: issue.data!.id }).patch({ columnId: doneColumnId });

    const view = await owner.api.projects({ projectKey: 'MKT' }).get();
    const names = new Map(view.data!.columns.map((c) => [c.id, c.name]));
    const inbox = await member.api.notifications.get({ query: { types: 'state_changed' } });
    expect(inbox.data!.items).toHaveLength(1);
    expect(inbox.data!.items[0]).toMatchObject({
      type: 'state_changed',
      fromState: names.get(columnId),
      toState: names.get(doneColumnId),
    });
  });

  it('unread count tracks reads', async () => {
    const { owner, columnId } = await setup();
    const member = await addMember(owner);
    await createIssue(owner.api, columnId, { assigneeUserId: member.userId });

    const first = await member.api.notifications.unread.get({ query: {} });
    expect(first.data!.unread).toBe(1);

    const inbox = await member.api.notifications.get({ query: {} });
    const id = inbox.data!.items[0].id;
    const read = await member.api.notifications({ id }).read.post({ read: true } as never);
    expect(read.status).toBe(204);

    expect((await member.api.notifications.unread.get({ query: {} })).data!.unread).toBe(0);

    // includeRead=false hides the now-read notification.
    const unreadOnly = await member.api.notifications.get({ query: { includeRead: 'false' } });
    expect(unreadOnly.data!.items).toHaveLength(0);
  });

  it('drops the notifications of a project the user was removed from', async () => {
    const { owner, columnId } = await setup();
    const member = await addMember(owner);
    await createIssue(owner.api, columnId, { assigneeUserId: member.userId });
    expect((await member.api.notifications.get({ query: {} })).data!.items).toHaveLength(1);

    await owner.api.projects({ projectKey: 'MKT' }).members({ userId: member.userId }).delete();

    expect((await member.api.notifications.get({ query: {} })).data!.items).toHaveLength(0);
    expect((await member.api.notifications.unread.get({ query: {} })).data!.unread).toBe(0);
  });

  it("a member cannot read or mutate another user's notification", async () => {
    const { owner, columnId } = await setup();
    const member = await addMember(owner);
    await createIssue(owner.api, columnId, { assigneeUserId: member.userId });
    const inbox = await member.api.notifications.get({ query: {} });
    const id = inbox.data!.items[0].id;

    // The owner does not own this notification: mutating it is a 404.
    const res = await owner.api.notifications({ id }).read.post({ read: true } as never);
    expect(res.status).toBe(404);
  });
});

// Push is the instance's, not the team's: it is on while the WEB_PUSH_* variables are
// set, and each member chooses its events per project like email and Telegram.
describe('push notifications', () => {
  const ENV = ['WEB_PUSH_VAPID_PUBLIC_KEY', 'WEB_PUSH_VAPID_PRIVATE_KEY', 'WEB_PUSH_SUBJECT'];
  const none = {
    assigned: false,
    mentioned: false,
    commented: false,
    state_changed: false,
    reacted: false,
    decision: false,
    project_update: false,
    digest: false,
  };
  let saved: (string | undefined)[];

  beforeEach(async () => {
    saved = ENV.map((name) => process.env[name]);
    await resetDb();
    process.env.WEB_PUSH_VAPID_PUBLIC_KEY =
      'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
    process.env.WEB_PUSH_VAPID_PRIVATE_KEY = 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw';
    process.env.WEB_PUSH_SUBJECT = 'mailto:ops@example.com';
  });

  afterEach(() => {
    ENV.forEach((name, i) => {
      if (saved[i] === undefined) delete process.env[name];
      else process.env[name] = saved[i];
    });
  });

  async function subscribeBrowser(member: Member): Promise<number> {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
      'deriveBits',
    ])) as CryptoKeyPair;
    const res = await member.api.push.subscriptions.post({
      endpoint: `https://example.com/push/${randomUUID()}`,
      keys: {
        p256dh: Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey)).toString(
          'base64url',
        ),
        auth: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url'),
      },
    });
    return res.data!.id;
  }

  function queuedPushes() {
    return db
      .select({ recipient: notificationDelivery.recipient, payload: notificationDelivery.payload })
      .from(notificationDelivery)
      .where(eq(notificationDelivery.channel, 'push'))
      .orderBy(asc(notificationDelivery.id));
  }

  it('queues one push per browser for the events the member turned on', async () => {
    const { owner, project, columnId } = await setup();
    const member = await addMember(owner);
    const browsers = [await subscribeBrowser(member), await subscribeBrowser(member)];
    await member.api.projects({ projectKey: 'MKT' })['notification-preferences'].put({
      emailEvents: none,
      telegramEvents: none,
      pushEvents: { ...none, assigned: true },
    });

    const issue = (await createIssue(owner.api, columnId, { assigneeUserId: member.userId })).data!;
    await owner.api.issues({ issueId: issue.id }).comments.post({ body: 'Started on it' });

    const inbox = (await member.api.notifications.get({ query: {} })).data!.items;
    expect(inbox.map((n) => n.type).sort()).toEqual(['assigned', 'commented']);
    const assigned = inbox.find((n) => n.type === 'assigned');
    const queued = await queuedPushes();
    expect(queued.map((row) => Number(row.recipient)).sort()).toEqual(browsers.sort());
    for (const row of queued) {
      expect(row.payload).toEqual({
        title: `${issue.identifier} Task`,
        text: `Assigned by ${assigned!.actorName}`,
        url: `${process.env.APP_URL}/${project.teamRef}/issue/${issue.identifier}`,
        tag: `inbox-${assigned!.id}`,
      });
    }
  });

  it('queues no push for a browser that subscribed with keys the instance no longer has', async () => {
    const { owner, columnId } = await setup();
    const member = await addMember(owner);
    await subscribeBrowser(member);
    await member.api.projects({ projectKey: 'MKT' })['notification-preferences'].put({
      emailEvents: none,
      telegramEvents: none,
      pushEvents: { ...none, assigned: true },
    });
    // A new key pair: the push services refuse this instance's token for the browser above.
    process.env.WEB_PUSH_VAPID_PUBLIC_KEY =
      'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
    process.env.WEB_PUSH_VAPID_PRIVATE_KEY = 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94';
    const current = await subscribeBrowser(member);

    await createIssue(owner.api, columnId, { assigneeUserId: member.userId });

    expect((await queuedPushes()).map((row) => Number(row.recipient))).toEqual([current]);
  });

  it('queues no push while push is off', async () => {
    const { owner, columnId } = await setup();
    const member = await addMember(owner);
    await subscribeBrowser(member);
    const all = { assigned: true, mentioned: true, commented: true, state_changed: true };
    await member.api.projects({ projectKey: 'MKT' })['notification-preferences'].put({
      emailEvents: none,
      telegramEvents: none,
      pushEvents: all,
    });
    delete process.env.WEB_PUSH_SUBJECT;

    await createIssue(owner.api, columnId, { assigneeUserId: member.userId });

    expect(await queuedPushes()).toEqual([]);
  });

  it('keeps the stored push events when a write leaves them out', async () => {
    const { owner } = await setup();
    const member = await addMember(owner);
    const prefs = member.api.projects({ projectKey: 'MKT' })['notification-preferences'];
    await prefs.put({
      emailEvents: none,
      telegramEvents: none,
      slackEvents: { ...none, commented: true },
      pushEvents: { ...none, mentioned: true },
    });

    const res = await prefs.put({ emailEvents: { ...none, assigned: true }, telegramEvents: none });

    expect(res.data).toMatchObject({
      emailEvents: { ...none, assigned: true },
      telegramEvents: none,
      slackEvents: { ...none, commented: true },
      pushEvents: { ...none, mentioned: true },
    });
  });

  it('queues a push with a tag of its own for an event the member turned off in the inbox', async () => {
    const { owner, columnId } = await setup();
    const member = await addMember(owner);
    await subscribeBrowser(member);
    await member.api.projects({ projectKey: 'MKT' })['notification-preferences'].put({
      inboxEvents: { ...none, mentioned: true },
      emailEvents: none,
      telegramEvents: none,
      pushEvents: { ...none, assigned: true },
    });

    await createIssue(owner.api, columnId, { assigneeUserId: member.userId });

    const pushes = await queuedPushes();
    expect(pushes).toHaveLength(1);
    expect(pushes[0]!.payload.tag).toMatch(/^inbox-[0-9a-f-]{36}$/);
    expect((await member.api.notifications.get({ query: {} })).data!.items).toEqual([]);
  });
});

// Slack goes through the app that serves the project's workspace; a member is reached at
// the Slack account they connected through it.
describe('slack notifications', () => {
  const none = {
    assigned: false,
    mentioned: false,
    commented: false,
    state_changed: false,
    reacted: false,
  };
  const realFetch = globalThis.fetch;
  let nonce = '';
  // The Slack account Slack confirms on the next connection.
  let slackUserId = '';

  beforeEach(async () => {
    await resetDb();
    const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://slack.com/api/auth.test') {
        return Response.json({ ok: true, bot_id: 'B1', team_id: 'T1', team: 'Acme' });
      }
      if (url === 'https://slack.com/api/openid.connect.token') {
        const claims = {
          aud: '1.2',
          nonce,
          'https://slack.com/user_id': slackUserId,
          'https://slack.com/team_id': 'T1',
        };
        return Response.json({ ok: true, id_token: `${part({})}.${part(claims)}.sig` });
      }
      return realFetch(input, init);
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  // The instance app, and the member's account connected through it.
  async function connect(owner: Member, member: Member, slackUser: string) {
    slackUserId = slackUser;
    await owner.api.god['slack-settings'].put({
      enabled: true,
      botToken: 'xoxb-1',
      clientId: '1.2',
      clientSecret: 'secret',
    });
    const { accounts } = member.api.slack;
    const url = new URL((await accounts({ slackTeamId: 'T1' }).link.post()).data!.url);
    nonce = url.searchParams.get('nonce')!;
    const done = await accounts.complete.post({
      code: 'code',
      state: url.searchParams.get('state')!,
    });
    expect(done.status).toBe(204);
  }

  function queuedSlack() {
    return db
      .select({ recipient: notificationDelivery.recipient, payload: notificationDelivery.payload })
      .from(notificationDelivery)
      .where(eq(notificationDelivery.channel, 'slack'))
      .orderBy(notificationDelivery.id);
  }

  it('queues a Slack message to the connected account for the events the member turned on', async () => {
    const { owner, project, columnId } = await setup();
    const member = await addMember(owner);
    await connect(owner, member, 'U-MEMBER');
    await member.api.projects({ projectKey: 'MKT' })['notification-preferences'].put({
      emailEvents: none,
      telegramEvents: none,
      slackEvents: { ...none, assigned: true },
    });

    const issue = (
      await createIssue(owner.api, columnId, {
        title: '<b>Loud</b> & co',
        assigneeUserId: member.userId,
      })
    ).data!;
    await owner.api.issues({ issueId: issue.id }).comments.post({ body: 'Started on it' });

    const inbox = (await member.api.notifications.get({ query: {} })).data!.items;
    const actor = inbox.find((n) => n.type === 'assigned')!.actorName;
    const url = `${process.env.APP_URL}/${project.teamRef}/issue/${issue.identifier}`;
    expect(await queuedSlack()).toEqual([
      {
        recipient: 'U-MEMBER',
        payload: {
          text: `📌 ${issue.identifier} <b>Loud</b> & co\n\nAssigned by ${actor}`,
          mrkdwn: `📌 <${url}|*${issue.identifier}*> &lt;b&gt;Loud&lt;/b&gt; &amp; co\n\nAssigned by ${actor}`,
          url,
        },
      },
    ]);
  });

  it('quotes the comment of a comment event, escaped and cut at 300 characters', async () => {
    const { owner, columnId } = await setup();
    const member = await addMember(owner);
    await connect(owner, member, 'U-MEMBER');
    await member.api.projects({ projectKey: 'MKT' })['notification-preferences'].put({
      emailEvents: none,
      telegramEvents: none,
      slackEvents: { ...none, commented: true },
    });
    const issue = (await createIssue(owner.api, columnId, { assigneeUserId: member.userId })).data!;
    const comments = owner.api.issues({ issueId: issue.id }).comments;
    await comments.post({ body: 'Started <now>\n& tested' });
    await comments.post({ body: 'a'.repeat(301) });

    const [short, long] = await queuedSlack();
    expect(short!.payload.mrkdwn).toEndWith('\n>Started &lt;now&gt;\n>&amp; tested');
    expect(short!.payload.text).toEndWith('\n\nStarted <now>\n& tested');
    expect(long!.payload.mrkdwn).toEndWith(`\n>${'a'.repeat(300)}…`);
  });

  async function useSmtp(owner: Member, teamId: number) {
    await owner.api.teams({ teamId })['notification-settings'].put({
      smtp: {
        enabled: true,
        host: 'smtp.example.com',
        port: 587,
        encryption: 'none',
        username: 'mailer@example.com',
        password: 'secret',
        timeout: null,
      },
    });
  }

  function queuedChannels() {
    return db
      .select({ channel: notificationDelivery.channel, payload: notificationDelivery.payload })
      .from(notificationDelivery)
      .orderBy(notificationDelivery.id);
  }

  it('queues a project update only on the channels the member turned on', async () => {
    const { owner, project } = await setup();
    const member = await addMember(owner);
    await connect(owner, member, 'U-MEMBER');
    await useSmtp(owner, project.teamId);
    const post = () =>
      owner.api.projects({ projectKey: 'MKT' }).updates.post({ health: 'at_risk', body: 'Late' });

    await post();
    expect(await queuedChannels()).toEqual([]);

    await member.api.projects({ projectKey: 'MKT' })['notification-preferences'].put({
      emailEvents: { ...none, project_update: true },
      telegramEvents: none,
      slackEvents: { ...none, project_update: true },
    });
    await post();
    const queued = await queuedChannels();
    expect(queued.map((row) => row.channel).sort()).toEqual(['email', 'slack']);
    const actor = (await member.api.notifications.get({ query: {} })).data!.items[0]!.actorName;
    const url = `${process.env.APP_URL}/${project.teamRef}/MKT/updates`;
    expect(queued.find((row) => row.channel === 'email')!.payload).toMatchObject({
      subject: `${actor} posted an update on Marketing: at risk`,
      url,
    });
    expect(queued.find((row) => row.channel === 'slack')!.payload).toMatchObject({
      text: `📣 Marketing\n\n${actor} posted an update on Marketing: at risk`,
      url,
    });
  });

  it('queues the email of a project update the member turned off in the inbox', async () => {
    const { owner, project } = await setup();
    const member = await addMember(owner);
    await useSmtp(owner, project.teamId);
    const inboxEvents = (
      await member.api.projects({ projectKey: 'MKT' })['notification-preferences'].get()
    ).data!.inboxEvents;
    await member.api.projects({ projectKey: 'MKT' })['notification-preferences'].put({
      inboxEvents: { ...inboxEvents, project_update: false },
      emailEvents: { ...none, project_update: true },
      telegramEvents: none,
    });

    await owner.api
      .projects({ projectKey: 'MKT' })
      .updates.post({ health: 'at_risk', body: 'Late' });

    expect((await member.api.notifications.get({ query: {} })).data!.items).toEqual([]);
    expect((await queuedChannels()).map((row) => row.channel)).toEqual(['email']);
  });

  it('queues a decision by email and Slack to a member who set nothing', async () => {
    const { owner, project, columnId } = await setup();
    const member = await addMember(owner);
    await connect(owner, member, 'U-MEMBER');
    await useSmtp(owner, project.teamId);
    const issue = (await createIssue(owner.api, columnId, { title: 'Name it' })).data!;

    await owner.api.issues({ issueId: issue.id }).decisions.post({
      askedUserId: member.userId,
      question: 'Which name?',
      options: ['Alpha', 'Beta'],
    });

    const queued = await queuedChannels();
    expect(queued.map((row) => row.channel).sort()).toEqual(['email', 'slack']);
    const email = queued.find((row) => row.channel === 'email')!.payload;
    const actor = (await member.api.notifications.get({ query: {} })).data!.items[0]!.actorName;
    expect(email.subject).toBe(`${actor} asked you for a decision on ${issue.identifier}`);
    expect(email.text).toContain('Which name?');
    expect(email.text).toContain('Alpha');
    expect(email.text).toContain('Beta');
    expect(email.url).toBe(`${process.env.APP_URL}/${project.teamRef}/issue/${issue.identifier}`);
  });

  it('follows the member’s settings for a decision on every channel', async () => {
    const { owner, project, columnId } = await setup();
    const member = await addMember(owner);
    await connect(owner, member, 'U-MEMBER');
    await useSmtp(owner, project.teamId);
    const prefs = member.api.projects({ projectKey: 'MKT' })['notification-preferences'];
    await prefs.put({
      emailEvents: { ...none, decision: false },
      telegramEvents: none,
      slackEvents: { ...none, decision: false },
    });
    const issue = (await createIssue(owner.api, columnId)).data!;
    const ask = () =>
      owner.api
        .issues({ issueId: issue.id })
        .decisions.post({ askedUserId: member.userId, question: 'Ship?' });

    await ask();
    expect(await queuedChannels()).toEqual([]);

    await prefs.put({
      emailEvents: { ...none, decision: true },
      telegramEvents: none,
      slackEvents: { ...none, decision: false },
    });
    await ask();
    const queued = await queuedChannels();
    expect(queued.map((row) => row.channel)).toEqual(['email']);
    // A free-text decision has no options paragraph: the link follows the question.
    expect(queued[0]!.payload.text).toEndWith(`Ship?\n\n${queued[0]!.payload.url}`);
  });

  it('queues a decision as Block Kit with a button per option', async () => {
    const { owner, project, columnId } = await setup();
    const member = await addMember(owner);
    await connect(owner, member, 'U-MEMBER');
    const issue = (await createIssue(owner.api, columnId, { title: 'Name <it>' })).data!;
    const ask = (body: Record<string, unknown>) =>
      owner.api.issues({ issueId: issue.id }).decisions.post({
        askedUserId: member.userId,
        ...body,
      } as never);
    const withOptions = (await ask({ question: 'A & B?', options: ['Alpha', 'x'.repeat(100)] }))
      .data!;
    const freeText = (await ask({ question: 'Why?' })).data!;

    const url = `${process.env.APP_URL}/${project.teamRef}/issue/${issue.identifier}`;
    const [buttons, link] = await queuedSlack();
    expect(buttons!.recipient).toBe('U-MEMBER');
    expect(buttons!.payload.mrkdwn).toBe(
      `Decision needed on <${url}|${issue.identifier} Name &lt;it&gt;>\nA &amp; B?`,
    );
    expect(buttons!.payload.blocks).toEqual([
      { type: 'section', text: { type: 'mrkdwn', text: buttons!.payload.mrkdwn } },
      {
        type: 'actions',
        elements: [
          {
            type: 'button',
            text: { type: 'plain_text', text: 'Alpha' },
            action_id: `decision:${withOptions.id}:0`,
            value: '0',
          },
          {
            type: 'button',
            text: { type: 'plain_text', text: 'x'.repeat(75) },
            action_id: `decision:${withOptions.id}:1`,
            value: '1',
          },
        ],
      },
    ]);
    expect(link!.payload.blocks).toEqual([
      { type: 'section', text: { type: 'mrkdwn', text: link!.payload.mrkdwn } },
      {
        type: 'actions',
        elements: [
          { type: 'button', text: { type: 'plain_text', text: "Answer in It's a Plan" }, url },
        ],
      },
    ]);
    expect(freeText.id).not.toBe(withOptions.id);
  });

  it('cuts a long decision question so the Slack section stays within 3000 characters', async () => {
    const { owner, columnId } = await setup();
    const member = await addMember(owner);
    await connect(owner, member, 'U-MEMBER');
    const issue = (await createIssue(owner.api, columnId)).data!;
    await owner.api
      .issues({ issueId: issue.id })
      .decisions.post({ askedUserId: member.userId, question: '&'.repeat(2000) });

    const [row] = await queuedSlack();
    const text = (row!.payload.blocks![0] as { text: { text: string } }).text.text;
    expect([...text].length).toBeLessThanOrEqual(3000);
    expect(text).toEndWith('&amp;…');
    expect(text).not.toMatch(/&(?!amp;)/);
  });

  it('queues nothing for a member with no connected account, or while the workspace has Slack off', async () => {
    const { owner, columnId } = await setup();
    const member = await addMember(owner);
    await connect(owner, owner, 'U-OWNER');
    const all = { ...none, assigned: true };
    await member.api.projects({ projectKey: 'MKT' })['notification-preferences'].put({
      emailEvents: none,
      telegramEvents: none,
      slackEvents: all,
    });
    await createIssue(owner.api, columnId, { assigneeUserId: member.userId });
    expect(await queuedSlack()).toEqual([]);

    await connect(owner, member, 'U-MEMBER');
    const workspaceId = (await owner.api.workspaces.get()).data!.find(
      (w) => w.role === 'owner',
    )!.id;
    await owner.api
      .workspaces({ workspaceId })
      ['slack-settings'].put({ enabled: false, own: false });
    await createIssue(owner.api, columnId, { assigneeUserId: member.userId });
    expect(await queuedSlack()).toEqual([]);
  });
});
