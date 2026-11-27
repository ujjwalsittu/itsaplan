import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { briefVisit, db, notificationDelivery, slackAppFingerprint } from '@repo/db';
import { eq } from 'drizzle-orm';
import { authedApi, createProject, type Api } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { linkSlack, SLACK_APP, stubSlack } from '#tests/helpers/slack';
import { runSlackDigest } from '../../slack-digest';

// The daily DMs: the brief at 09:00 local and the milestone alert, each queued at most once
// per user per local day. The worker sends the queued rows.

let restore: () => void;

beforeEach(async () => {
  await resetDb();
  restore = stubSlack().restore;
});

afterEach(() => restore());

// No route reads the outbox, and its rows are what the worker sends.
const queued = () =>
  db
    .select({
      projectId: notificationDelivery.projectId,
      workspaceId: notificationDelivery.workspaceId,
      channel: notificationDelivery.channel,
      recipient: notificationDelivery.recipient,
      payload: notificationDelivery.payload,
    })
    .from(notificationDelivery)
    .orderBy(notificationDelivery.id);

const ownWorkspace = async (api: Api) =>
  (await api.workspaces.get()).data!.find((w) => w.role === 'owner')!.id;

// Noon UTC of the current day, so issues made now fall in the brief's last day.
function noonUtc(): Date {
  const now = new Date();
  now.setUTCHours(12, 0, 0, 0);
  return now;
}

async function setup({ assigned = true, before = async () => {} } = {}) {
  const god = authedApi((await signUpTestUser()).cookie);
  await god.god['slack-settings'].put({ enabled: true, ...SLACK_APP });
  await before();
  const owner = await signUpTestUser();
  const api = authedApi(owner.cookie);
  await createProject(api, { key: 'MKT', name: 'Marketing' });
  await linkSlack(api, 'U-OWNER');
  const columnId = (await api.projects({ projectKey: 'MKT' }).get()).data!.columns[0].id;
  if (assigned) {
    await api
      .projects({ projectKey: 'MKT' })
      .issues.post({ columnId, title: 'Write copy', assigneeUserId: owner.userId });
  }
  const sentOn = async () => {
    const [row] = await db.select().from(briefVisit).where(eq(briefVisit.userId, owner.userId));
    return row;
  };
  return { api, owner, columnId, sentOn };
}

describe('slack digest', () => {
  it('queues the brief once a day as a DM with a link to the Brief', async () => {
    const { api, sentOn } = await setup();
    const now = noonUtc();

    await runSlackDigest(now);
    await runSlackDigest(new Date(now.getTime() + 3_600_000));

    const rows = await queued();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      projectId: null,
      workspaceId: await ownWorkspace(api),
      channel: 'slack',
      recipient: 'U-OWNER',
      payload: { text: expect.stringContaining('1 need you') },
    });
    expect(JSON.stringify(rows[0]!.payload.blocks)).toContain(`${process.env.APP_URL}/brief`);
    expect((await sentOn())?.slackBriefSentOn).toBe(now.toISOString().slice(0, 10));
  });

  it('names a workspace of the recipient’s own projects and the app that composed it', async () => {
    // Another tenant's workspace, served by the instance app too, comes first.
    const { api } = await setup({
      before: async () => {
        const other = authedApi((await signUpTestUser()).cookie);
        await createProject(other, { key: 'OTH', name: 'Other' });
      },
    });

    await runSlackDigest(noonUtc());

    const rows = await queued();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.workspaceId).toBe(await ownWorkspace(api));
    expect(rows[0]!.payload.slackApp).toBe(slackAppFingerprint('xoxb-instance'));
  });

  it('queues one brief when two runs claim the same user at once', async () => {
    await setup();
    const now = noonUtc();

    await Promise.all([runSlackDigest(now), runSlackDigest(now)]);

    expect(await queued()).toHaveLength(1);
  });

  it('waits for 09:00 in the user’s time zone', async () => {
    const { api } = await setup();
    await api.account.preferences.patch({ timezone: 'America/Los_Angeles' });
    const now = noonUtc(); // 04:00 in Los Angeles

    await runSlackDigest(now);
    expect(await queued()).toHaveLength(0);

    await runSlackDigest(new Date(now.getTime() + 5 * 3_600_000)); // 09:00
    expect(await queued()).toHaveLength(1);
  });

  it('queues nothing for an empty brief and does not try again that day', async () => {
    const { sentOn } = await setup({ assigned: false });
    const now = noonUtc();

    await runSlackDigest(now);

    expect(await queued()).toHaveLength(0);
    expect(await sentOn()).toMatchObject({
      slackBriefSentOn: now.toISOString().slice(0, 10),
      slackAlertsSentOn: now.toISOString().slice(0, 10),
    });
  });

  it('queues nothing for a user who turned the digest off', async () => {
    const { api } = await setup();
    const defaults = (await api.account['notification-preferences'].get()).data!.defaults;
    await api.account['notification-preferences'].patch({
      defaults: { ...defaults, slackEvents: { ...defaults.slackEvents, digest: false } },
    });

    await runSlackDigest(noonUtc());

    expect(await queued()).toHaveLength(0);
  });

  it('alerts once about a milestone due tomorrow that has open issues', async () => {
    const { api, owner, columnId } = await setup({ assigned: false });
    const now = noonUtc();
    const tomorrow = new Date(now.getTime() + 86_400_000).toISOString().slice(0, 10);
    const milestoneId = (
      await api
        .projects({ projectKey: 'MKT' })
        .milestones.post({ title: 'Beta', targetDate: tomorrow })
    ).data!.id;
    await api
      .projects({ projectKey: 'MKT' })
      .issues.post({ columnId, title: 'Polish', milestoneId, assigneeUserId: owner.userId });

    await runSlackDigest(now);
    await runSlackDigest(now);

    const alerts = (await queued()).filter((row) => row.payload.text.includes('Milestones'));
    expect(alerts).toHaveLength(1);
    expect(JSON.stringify(alerts[0]!.payload.blocks)).toContain(
      '*Beta* (MKT) due tomorrow: 1 of 1 open, 1 yours',
    );
  });

  it('queues for the app that serves the projects, and only their issues', async () => {
    const { api, owner } = await setup();
    // Another tenant installs an app of its own in the same Slack workspace.
    const other = authedApi((await signUpTestUser()).cookie);
    await createProject(other, { key: 'OPS', name: 'Operations' });
    const workspaceId = await ownWorkspace(other);
    const own = await other.workspaces({ workspaceId })['slack-settings'].put({
      enabled: true,
      own: true,
      ...SLACK_APP,
      botToken: 'xoxb-other',
    });
    expect(own.status).toBe(200);
    const invite = await other
      .projects({ projectKey: 'OPS' })
      .invites.post({ email: owner.email, role: 'member' });
    await authedApi(owner.cookie).invites({ token: invite.data!.token }).accept.post();
    const opsColumn = (await other.projects({ projectKey: 'OPS' }).get()).data!.columns[0].id;
    await other
      .projects({ projectKey: 'OPS' })
      .issues.post({ columnId: opsColumn, title: 'Secret plan', assigneeUserId: owner.userId });

    await runSlackDigest(noonUtc());

    const rows = await queued();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ workspaceId: await ownWorkspace(api), recipient: 'U-OWNER' });
    expect(JSON.stringify(rows[0]!.payload)).toContain('Write copy');
    expect(JSON.stringify(rows[0]!.payload)).not.toContain('Secret plan');
    expect(JSON.stringify(rows[0]!.payload)).not.toContain('OPS');
  });

  it('queues nothing for a user with no Slack link', async () => {
    const god = authedApi((await signUpTestUser()).cookie);
    await god.god['slack-settings'].put({ enabled: true, ...SLACK_APP });
    const owner = await signUpTestUser();
    const api = authedApi(owner.cookie);
    await createProject(api, { key: 'MKT', name: 'Marketing' });
    const columnId = (await api.projects({ projectKey: 'MKT' }).get()).data!.columns[0].id;
    await api
      .projects({ projectKey: 'MKT' })
      .issues.post({ columnId, title: 'Write copy', assigneeUserId: owner.userId });

    await runSlackDigest(noonUtc());

    expect(await queued()).toHaveLength(0);
  });
});
