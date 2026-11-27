import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { briefVisit, db } from '@repo/db';
import { eq } from 'drizzle-orm';
import { authedApi, createProject } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { linkSlack, SLACK_APP, stubSlack } from '#tests/helpers/slack';
import { runSlackDigest } from '../../slack-digest';
import type { PostSlack, SlackResult } from '../../slack-client';

// The daily DMs: the brief at 09:00 local and the milestone alert, each sent at most once per
// user per local day. Slack is a recording stand-in passed to the run.

let restore: () => void;

beforeEach(async () => {
  await resetDb();
  restore = stubSlack().restore;
});

afterEach(() => restore());

interface Sent {
  botToken: string;
  method: string;
  body: Record<string, unknown>;
}

function slackClient(answer: () => SlackResult = () => ({ ok: true })) {
  const sent: Sent[] = [];
  const postSlack: PostSlack = async (botToken, method, body) => {
    sent.push({ botToken, method, body });
    return answer();
  };
  return { sent, deps: { postSlack } };
}

// Noon UTC of the current day, so issues made now fall in the brief's last day.
function noonUtc(): Date {
  const now = new Date();
  now.setUTCHours(12, 0, 0, 0);
  return now;
}

async function setup({ assigned = true } = {}) {
  const god = authedApi((await signUpTestUser()).cookie);
  await god.god['slack-settings'].put({ enabled: true, ...SLACK_APP });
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
  it('sends the brief once a day as a DM with a link to the Brief', async () => {
    const { sentOn } = await setup();
    const { sent, deps } = slackClient();
    const now = noonUtc();

    await runSlackDigest(now, deps);
    await runSlackDigest(new Date(now.getTime() + 3_600_000), deps);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      botToken: 'xoxb-instance',
      method: 'chat.postMessage',
      body: { channel: 'U-OWNER', text: expect.stringContaining('1 need you') },
    });
    expect(JSON.stringify(sent[0]!.body.blocks)).toContain(`${process.env.APP_URL}/brief`);
    expect((await sentOn())?.slackBriefSentOn).toBe(now.toISOString().slice(0, 10));
  });

  it('sends one brief when two runs claim the same user at once', async () => {
    await setup();
    const { sent, deps } = slackClient();
    const now = noonUtc();

    await Promise.all([runSlackDigest(now, deps), runSlackDigest(now, deps)]);

    expect(sent).toHaveLength(1);
  });

  it('waits for 09:00 in the user’s time zone', async () => {
    const { api } = await setup();
    await api.account.preferences.patch({ timezone: 'America/Los_Angeles' });
    const { sent, deps } = slackClient();
    const now = noonUtc(); // 04:00 in Los Angeles

    await runSlackDigest(now, deps);
    expect(sent).toHaveLength(0);

    await runSlackDigest(new Date(now.getTime() + 5 * 3_600_000), deps); // 09:00
    expect(sent).toHaveLength(1);
  });

  it('sends nothing for an empty brief and does not try again that day', async () => {
    const { sentOn } = await setup({ assigned: false });
    const { sent, deps } = slackClient();
    const now = noonUtc();

    await runSlackDigest(now, deps);

    expect(sent).toHaveLength(0);
    expect(await sentOn()).toMatchObject({
      slackBriefSentOn: now.toISOString().slice(0, 10),
      slackAlertsSentOn: now.toISOString().slice(0, 10),
    });
  });

  it('gives the day back when Slack is down, so the next run sends', async () => {
    const { sentOn } = await setup();
    let answer: SlackResult = { ok: false, retryable: true, error: 'ratelimited' };
    const { sent, deps } = slackClient(() => answer);
    const now = noonUtc();

    await runSlackDigest(now, deps);
    expect((await sentOn())?.slackBriefSentOn).toBeNull();

    answer = { ok: true };
    await runSlackDigest(now, deps);
    expect(sent).toHaveLength(2);
    expect((await sentOn())?.slackBriefSentOn).toBe(now.toISOString().slice(0, 10));
  });

  it('gives the day back when the send throws', async () => {
    const { sentOn } = await setup();
    const { deps } = slackClient(() => {
      throw new Error('socket closed');
    });

    await runSlackDigest(noonUtc(), deps);
    expect((await sentOn())?.slackBriefSentOn).toBeNull();
  });

  it('keeps the day when Slack refuses for good, so it does not try again that day', async () => {
    const { sentOn } = await setup();
    const { sent, deps } = slackClient(() => ({
      ok: false,
      retryable: false,
      error: 'channel_not_found',
    }));
    const now = noonUtc();

    await runSlackDigest(now, deps);
    await runSlackDigest(now, deps);
    expect(sent).toHaveLength(1);
    expect((await sentOn())?.slackBriefSentOn).toBe(now.toISOString().slice(0, 10));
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
    const { sent, deps } = slackClient();

    await runSlackDigest(now, deps);
    await runSlackDigest(now, deps);

    const alerts = sent.filter((s) => String(s.body.text).includes('Milestones'));
    expect(alerts).toHaveLength(1);
    expect(JSON.stringify(alerts[0]!.body.blocks)).toContain(
      '*Beta* (MKT) due tomorrow: 1 of 1 open, 1 yours',
    );
  });

  it('sends through the app that serves the projects, and only their issues', async () => {
    const { owner } = await setup();
    // Another tenant installs an app of its own in the same Slack workspace.
    const other = authedApi((await signUpTestUser()).cookie);
    await createProject(other, { key: 'OPS', name: 'Operations' });
    const workspaceId = (await other.workspaces.get()).data!.find((w) => w.role === 'owner')!.id;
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
    const { sent, deps } = slackClient();

    await runSlackDigest(noonUtc(), deps);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ botToken: 'xoxb-instance', body: { channel: 'U-OWNER' } });
    expect(JSON.stringify(sent[0]!.body)).toContain('Write copy');
    expect(JSON.stringify(sent[0]!.body)).not.toContain('Secret plan');
    expect(JSON.stringify(sent[0]!.body)).not.toContain('OPS');
  });

  it('sends nothing to a user with no Slack link', async () => {
    const god = authedApi((await signUpTestUser()).cookie);
    await god.god['slack-settings'].put({ enabled: true, ...SLACK_APP });
    const owner = await signUpTestUser();
    const api = authedApi(owner.cookie);
    await createProject(api, { key: 'MKT', name: 'Marketing' });
    const columnId = (await api.projects({ projectKey: 'MKT' }).get()).data!.columns[0].id;
    await api
      .projects({ projectKey: 'MKT' })
      .issues.post({ columnId, title: 'Write copy', assigneeUserId: owner.userId });
    const { sent, deps } = slackClient();

    await runSlackDigest(noonUtc(), deps);

    expect(sent).toHaveLength(0);
  });
});
