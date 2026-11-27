import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { Elysia } from 'elysia';
import {
  db,
  decisionRequest,
  getInstanceSlackConfig,
  readWorkspaceSlackConfig,
  slackAppForProject,
  userSlackAccount,
  workspaceSlackSetting,
} from '@repo/db';
import { HttpError } from '#shared/lib';
import { errors } from '#shared/responses';
import { escapeMrkdwn } from '#modules/notifications/outbound';
import { answerDecision } from './decisions';
import { SlackInteractivityBody, SlackInteractivityResponse } from './model';

// Button clicks on the Slack messages. Slack sends them with no session, mounted on the root
// app like the git webhook receiver: the signature made with the Slack app's signing secret
// is the authentication. The body is read as text so the signature is checked over the exact
// bytes Slack signed.

const MAX_SKEW_SECONDS = 300;
const REPLY_TIMEOUT_MS = 2500;
const SLACK_SECTION_MAX = 3000;
const DECISION_ACTION = /^decision:(\d+):(\d{1,3})$/;

interface SlackPayload {
  type?: string;
  team?: { id?: string };
  user?: { id?: string; team_id?: string };
  response_url?: string;
  actions?: { action_id?: string }[];
}

function readPayload(raw: string): SlackPayload {
  try {
    const payload = JSON.parse(new URLSearchParams(raw).get('payload') ?? '');
    if (payload && typeof payload === 'object') return payload as SlackPayload;
  } catch {
    // Answered below.
  }
  throw new HttpError(400, 'Invalid payload');
}

// The signing secrets of every app installed in the Slack workspace: several product
// workspaces may each run their own app in the same Slack workspace.
async function signingSecrets(slackTeamId: string): Promise<string[]> {
  const rows = await db
    .select({ workspaceId: workspaceSlackSetting.workspaceId })
    .from(workspaceSlackSetting);
  const apps = [
    ...(await Promise.all(rows.map((row) => readWorkspaceSlackConfig(row.workspaceId)))),
    await getInstanceSlackConfig(),
  ];
  return apps.flatMap((app) =>
    app.slackTeamId === slackTeamId && app.signingSecret ? [app.signingSecret] : [],
  );
}

function signatureValid(secret: string, raw: string, ts: string, signature: string): boolean {
  const expected = Buffer.from(
    `v0=${createHmac('sha256', secret).update(`v0:${ts}:${raw}`).digest('hex')}`,
  );
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

async function verify(raw: string, headers: Record<string, string | undefined>, teamId: string) {
  const ts = headers['x-slack-request-timestamp'] ?? '';
  const signature = headers['x-slack-signature'] ?? '';
  const seconds = Number(ts);
  const fresh = /^\d+$/.test(ts) && Math.abs(Date.now() / 1000 - seconds) <= MAX_SKEW_SECONDS;
  const secrets = fresh && teamId ? await signingSecrets(teamId) : [];
  if (!secrets.some((secret) => signatureValid(secret, raw, ts, signature)))
    throw new HttpError(401, 'Invalid signature');
}

// Slack takes 3 seconds for the answer, so the reply is not awaited.
function reply(responseUrl: string | undefined, body: Record<string, unknown>): void {
  if (!responseUrl?.startsWith('https://hooks.slack.com/')) return;
  fetch(responseUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REPLY_TIMEOUT_MS),
  }).catch((err: unknown) => console.error('[slack] interactivity reply failed:', err));
}

const ephemeral = (text: string) => ({
  response_type: 'ephemeral',
  replace_original: false,
  text,
});

function answered(question: string, line: string) {
  const chars = [...escapeMrkdwn(question)];
  const shown =
    chars.length > SLACK_SECTION_MAX
      ? `${chars.slice(0, SLACK_SECTION_MAX - 1).join('')}…`
      : chars.join('');
  return {
    replace_original: true,
    text: `${question}\n${line}`,
    blocks: [
      { type: 'section', text: { type: 'mrkdwn', text: shown } },
      { type: 'context', elements: [{ type: 'mrkdwn', text: escapeMrkdwn(line) }] },
    ],
  };
}

async function clickDecision(
  payload: SlackPayload,
  teamId: string,
  decisionId: number,
  index: number,
): Promise<void> {
  const respond = (body: Record<string, unknown>) => reply(payload.response_url, body);
  const [link] = await db
    .select({ userId: userSlackAccount.userId })
    .from(userSlackAccount)
    .where(
      and(
        eq(userSlackAccount.slackTeamId, teamId),
        eq(userSlackAccount.slackUserId, payload.user?.id ?? ''),
      ),
    );
  if (!link) return respond(ephemeral("Link your Slack account in It's a Plan first."));
  const [decision] = await db
    .select()
    .from(decisionRequest)
    .where(eq(decisionRequest.id, decisionId));
  if (!decision) return respond(ephemeral('This decision no longer exists.'));
  // A click counts only from the Slack workspace the decision's project sends to.
  if ((await slackAppForProject(decision.projectId))?.slackTeamId !== teamId) return;
  const option = decision.options[index];
  if (option === undefined) return respond(ephemeral('That option is no longer available.'));
  try {
    const done = await answerDecision(decisionId, link.userId, option);
    respond(answered(done.question, `Answered: ${done.answer}`));
  } catch (err) {
    if (!(err instanceof HttpError)) throw err;
    if (err.status !== 409) return respond(ephemeral(err.message));
    const [now] = await db
      .select({ status: decisionRequest.status, answer: decisionRequest.answer })
      .from(decisionRequest)
      .where(eq(decisionRequest.id, decisionId));
    const line = now?.answer ? `Already ${now.status}: ${now.answer}` : `Already ${now?.status}`;
    respond(answered(decision.question, line));
  }
}

export const slackInteractivityRoutes = new Elysia({
  name: 'slack-interactivity',
  detail: { tags: ['Slack'] },
}).post(
  '/slack/interactivity',
  async ({ body, headers }) => {
    const payload = readPayload(body);
    const teamId = payload.team?.id ?? payload.user?.team_id ?? '';
    await verify(body, headers, teamId);
    if (payload.type !== 'block_actions') return { ok: true };
    const match = payload.actions
      ?.map((a) => DECISION_ACTION.exec(a.action_id ?? ''))
      .find((m) => m !== null);
    if (!match) return { ok: true };
    try {
      await clickDecision(payload, teamId, Number(match[1]), Number(match[2]));
    } catch (err) {
      console.error('[slack] decision click failed:', err);
      reply(payload.response_url, ephemeral("Something went wrong. Answer in It's a Plan."));
    }
    return { ok: true };
  },
  {
    parse: 'text',
    body: SlackInteractivityBody,
    response: { 200: SlackInteractivityResponse, ...errors(400, 401) },
    detail: {
      summary: 'Receive a Slack button click',
      description:
        'Receive the interactivity requests of the Slack app, verify them with its signing ' +
        'secret, and answer a decision when its asked person clicks an option button.',
    },
  },
);
