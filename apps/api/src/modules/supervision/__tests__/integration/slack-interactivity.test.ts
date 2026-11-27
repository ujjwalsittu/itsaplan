import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { app } from '../../../../app';
import { authedApi, createProject } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { createRole } from '#tests/helpers/roles';
import { linkSlack, SLACK_APP, stubSlack, type SlackCall } from '#tests/helpers/slack';

// A click on a decision button arrives signed with the Slack app's signing secret, as
// the asked person's Slack account. The reply goes to the message's response_url.

const SECRET = 'sign-instance';
const RESPONSE_URL = 'https://hooks.slack.com/actions/T1/1/abc';

let slack: { calls: SlackCall[]; restore: () => void };

beforeEach(async () => {
  await resetDb();
  slack = stubSlack();
});

afterEach(() => slack.restore());

async function setup() {
  const god = authedApi((await signUpTestUser()).cookie);
  const res = await god.god['slack-settings'].put({
    enabled: true,
    ...SLACK_APP,
    signingSecret: SECRET,
  });
  expect(res.status).toBe(200);
  const owner = await signUpTestUser();
  const api = authedApi(owner.cookie);
  await createProject(api, { key: 'MKT', name: 'Marketing' });
  const join = async () => {
    const u = await signUpTestUser();
    const member = authedApi(u.cookie);
    const invite = await api
      .projects({ projectKey: 'MKT' })
      .invites.post({ email: u.email, role: 'member' });
    await member.invites({ token: invite.data!.token }).accept.post();
    return { api: member, userId: u.userId };
  };
  const asked = await join();
  const columns = (await api.projects({ projectKey: 'MKT' }).get()).data!.columns;
  const issue = (
    await api
      .projects({ projectKey: 'MKT' })
      .issues.post({ columnId: columns[0].id, title: 'Name' })
  ).data!;
  const decision = (
    await api.issues({ issueId: issue.id }).decisions.post({
      askedUserId: asked.userId,
      question: 'Which name?',
      options: ['Alpha', 'Beta'],
    })
  ).data!;
  const status = async () =>
    (await api.issues({ issueId: issue.id }).decisions.get({ query: {} })).data!.find(
      (d) => d.id === decision.id,
    )!;
  return { god, api, asked, join, decision, issue, status };
}

function sign(body: string, ts: number, secret = SECRET) {
  return `v0=${createHmac('sha256', secret).update(`v0:${ts}:${body}`).digest('hex')}`;
}

async function click(
  payload: Record<string, unknown> | string,
  opts: { secret?: string; ts?: number; signature?: string; pad?: number } = {},
) {
  const raw = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const body = `payload=${encodeURIComponent(raw)}${opts.pad ? `&pad=${'x'.repeat(opts.pad)}` : ''}`;
  const ts = opts.ts ?? Math.floor(Date.now() / 1000);
  const res = await app.handle(
    new Request('http://localhost/slack/interactivity', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'x-slack-request-timestamp': String(ts),
        'x-slack-signature': opts.signature ?? sign(body, ts, opts.secret),
      },
      body,
    }),
  );
  return res.status;
}

const action = (decisionId: number, index: number, slackUserId = 'U-ASKED', teamId = 'T1') => ({
  type: 'block_actions',
  team: { id: teamId },
  user: { id: slackUserId, team_id: teamId },
  response_url: RESPONSE_URL,
  actions: [{ action_id: `decision:${decisionId}:${index}`, value: String(index) }],
});

const replies = () => slack.calls.filter((c) => c.url === RESPONSE_URL).map((c) => c.body);

describe('slack interactivity', () => {
  it('answers the decision as the linked asked person and replaces the message', async () => {
    const { asked, decision, status } = await setup();
    await linkSlack(asked.api, 'U-ASKED');

    expect(await click(action(decision.id, 1))).toBe(200);

    expect(await status()).toMatchObject({ status: 'answered', answer: 'Beta' });
    expect(replies()).toEqual([
      expect.objectContaining({
        replace_original: true,
        text: expect.stringContaining('Answered: Beta'),
      }),
    ]);
    expect(JSON.stringify(replies()[0])).toContain('Which name?');
  });

  it('says "Already answered" on a second click', async () => {
    const { asked, decision } = await setup();
    await linkSlack(asked.api, 'U-ASKED');

    await click(action(decision.id, 0));
    expect(await click(action(decision.id, 1))).toBe(200);

    expect(replies()[1]).toMatchObject({
      replace_original: true,
      text: expect.stringContaining('Already answered: Alpha'),
    });
  });

  it('refuses a click by someone other than the asked person', async () => {
    const { join, decision, status } = await setup();
    const other = await join();
    await linkSlack(other.api, 'U-OTHER');

    expect(await click(action(decision.id, 0, 'U-OTHER'))).toBe(200);

    expect(await status()).toMatchObject({ status: 'open' });
    expect(replies()).toEqual([
      {
        response_type: 'ephemeral',
        replace_original: false,
        text: 'Only the asked person can answer',
      },
    ]);
  });

  it('asks a Slack user with no link to connect first', async () => {
    const { decision, status } = await setup();

    expect(await click(action(decision.id, 0, 'U-NOBODY'))).toBe(200);

    expect(await status()).toMatchObject({ status: 'open' });
    expect(replies()).toEqual([
      {
        response_type: 'ephemeral',
        replace_original: false,
        text: "Link your Slack account in It's a Plan first.",
      },
    ]);
  });

  it('says an option that is gone is no longer available', async () => {
    const { asked, decision, status } = await setup();
    await linkSlack(asked.api, 'U-ASKED');

    await click(action(decision.id, 7));

    expect(await status()).toMatchObject({ status: 'open' });
    expect(replies()).toMatchObject([{ text: 'That option is no longer available.' }]);
  });

  it('refuses a bad, old or unknown signature with 401 and answers nothing', async () => {
    const { asked, decision, status } = await setup();
    await linkSlack(asked.api, 'U-ASKED');
    const now = Math.floor(Date.now() / 1000);

    expect(await click(action(decision.id, 0), { secret: 'wrong' })).toBe(401);
    expect(await click(action(decision.id, 0), { signature: 'v0=abc' })).toBe(401);
    expect(await click(action(decision.id, 0), { ts: now - 301 })).toBe(401);
    expect(await click(action(decision.id, 0, 'U-ASKED', 'T9'))).toBe(401);

    expect(await status()).toMatchObject({ status: 'open' });
    expect(replies()).toEqual([]);
    expect(await click(action(decision.id, 0), { ts: now - 299 })).toBe(200);
  });

  it('refuses every click while the app has no signing secret', async () => {
    const god = authedApi((await signUpTestUser()).cookie);
    await god.god['slack-settings'].put({ enabled: true, ...SLACK_APP });

    expect(await click(action(1, 0))).toBe(401);
  });

  it('refuses a click signed by another tenant’s app in the same Slack workspace', async () => {
    const { asked, decision, status } = await setup();
    await linkSlack(asked.api, 'U-ASKED');
    const attacker = authedApi((await signUpTestUser()).cookie);
    const workspaceId = (await attacker.workspaces.get()).data!.find((w) => w.role === 'owner')!.id;
    const own = await attacker.workspaces({ workspaceId })['slack-settings'].put({
      enabled: true,
      own: true,
      ...SLACK_APP,
      botToken: 'xoxb-other',
      signingSecret: 'sign-attacker',
    });
    expect(own.status).toBe(200);

    expect(await click(action(decision.id, 0), { secret: 'sign-attacker' })).toBe(401);
    expect(await status()).toMatchObject({ status: 'open' });
    expect(replies()).toEqual([]);

    expect(await click(action(decision.id, 0))).toBe(200);
    expect(await status()).toMatchObject({ status: 'answered', answer: 'Alpha' });
  });

  it('refuses the secret of an app that does not serve the project', async () => {
    const { api, asked, decision, status } = await setup();
    await linkSlack(asked.api, 'U-ASKED');
    const workspaceId = (await api.workspaces.get()).data!.find((w) => w.role === 'owner')!.id;
    const settings = api.workspaces({ workspaceId })['slack-settings'];
    // Stored but not in use: the workspace still sends through the instance app.
    await settings.put({
      enabled: true,
      own: false,
      ...SLACK_APP,
      botToken: 'xoxb-other',
      signingSecret: 'sign-unused',
    });

    expect(await click(action(decision.id, 0), { secret: 'sign-unused' })).toBe(401);

    await settings.put({ enabled: false, own: false });
    expect(await click(action(decision.id, 0))).toBe(401);
    expect(await status()).toMatchObject({ status: 'open' });
  });

  it('answers a click on a decision that does not exist like a bad signature', async () => {
    const { decision } = await setup();

    expect(await click(action(decision.id + 1000, 0))).toBe(401);
  });

  it('answers 400 to a payload that is not JSON, and ignores other actions', async () => {
    await setup();

    expect(await click('not json')).toBe(400);
    expect(
      await click({ type: 'block_actions', team: { id: 'T1' }, user: { id: 'U1' }, actions: [] }),
    ).toBe(200);
    expect(replies()).toEqual([]);
  });

  it('refuses a click on a decision of an archived project', async () => {
    const { api, asked, decision, status } = await setup();
    await linkSlack(asked.api, 'U-ASKED');
    const project = (await api.projects.get()).data!.find((p) => p.key === 'MKT')!;
    const archived = await api
      .teams({ teamId: project.teamId })
      .projects({ projectId: project.id })
      .archive.post();
    expect(archived.status).toBe(200);

    expect(await click(action(decision.id, 0))).toBe(200);

    expect(await status()).toMatchObject({ status: 'open' });
    expect(replies()).toMatchObject([
      { response_type: 'ephemeral', text: expect.stringContaining('archived') },
    ]);
  });

  it('refuses a click from a linked person who can no longer read issues', async () => {
    const { api, asked, decision, status } = await setup();
    await linkSlack(asked.api, 'U-ASKED');
    const blind = await createRole(api, 'MKT', { name: 'Blind', permissions: {} });
    const set = await api
      .projects({ projectKey: 'MKT' })
      .members({ userId: asked.userId })
      .patch({ role: 'member', roleId: blind.data!.id });
    expect(set.status).toBe(204);

    expect(await click(action(decision.id, 0))).toBe(200);

    expect(await status()).toMatchObject({ status: 'open' });
    expect(replies()).toMatchObject([{ response_type: 'ephemeral' }]);
  });

  it('refuses a decision id beyond the integer range like a bad signature', async () => {
    await setup();

    expect(await click(action(2147483648, 0))).toBe(401);
    expect(await click(action(Number('9'.repeat(20)), 0))).toBe(401);
  });

  it('refuses a body over 200000 characters', async () => {
    const { decision } = await setup();

    expect(await click(action(decision.id, 0), { pad: 200_000 })).toBe(400);
  });

  it('escapes the question in the fallback text', async () => {
    const { api, asked, issue } = await setup();
    await linkSlack(asked.api, 'U-ASKED');
    const d = (
      await api.issues({ issueId: issue.id }).decisions.post({
        askedUserId: asked.userId,
        question: '<!channel> & more',
        options: ['Yes'],
      })
    ).data!;

    await click(action(d.id, 0));

    expect(replies()[0]).toMatchObject({ text: expect.stringContaining('&lt;!channel&gt; &amp;') });
  });

  it('never replies to a response_url outside hooks.slack.com', async () => {
    const { decision } = await setup();

    for (const url of [
      'https://evil.test/x',
      'http://hooks.slack.com/x',
      'https://hooks.slack.com.evil.test/x',
    ]) {
      await click({ ...action(decision.id, 0, 'U-NOBODY'), response_url: url });
    }

    expect(slack.calls).toEqual([]);
  });
});
