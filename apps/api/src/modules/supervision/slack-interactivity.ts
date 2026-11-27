import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { Elysia } from 'elysia';
import { db, decisionRequest, slackAppForProject, userSlackAccount } from '@repo/db';
import { assertPermission, assertProjectWritable } from '#shared/access';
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
const MAX_ID = 2_147_483_647;
// Checked in the handler: this route is outside the planner, whose error handler turns a
// schema rejection into the 400 the route declares.
const MAX_BODY = 200_000;

interface SlackPayload {
  type?: string;
  team?: { id?: string };
  user?: { id?: string; team_id?: string };
  response_url?: string;
  actions?: { action_id?: string }[];
}

function readPayload(raw: string): SlackPayload {
  if (raw.length > MAX_BODY) throw new HttpError(400, 'Invalid payload');
  try {
    const payload = JSON.parse(new URLSearchParams(raw).get('payload') ?? '');
    if (payload && typeof payload === 'object') return payload as SlackPayload;
  } catch {
    // Answered below.
  }
  throw new HttpError(400, 'Invalid payload');
}

function signatureValid(secret: string, raw: string, ts: string, signature: string): boolean {
  const expected = Buffer.from(
    `v0=${createHmac('sha256', secret).update(`v0:${ts}:${raw}`).digest('hex')}`,
  );
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

type DecisionRow = typeof decisionRequest.$inferSelect;

// The click is checked against the one app that serves the decision's project: other apps
// installed in the same Slack workspace belong to other tenants, and their secrets prove
// nothing about this decision. Every failure is the same 401, so a decision's existence
// does not show.
async function verifiedDecision(
  raw: string,
  headers: Record<string, string | undefined>,
  teamId: string,
  decisionId: number,
): Promise<DecisionRow> {
  const refused = new HttpError(401, 'Invalid signature');
  const ts = headers['x-slack-request-timestamp'] ?? '';
  const signature = headers['x-slack-signature'] ?? '';
  if (!/^\d+$/.test(ts) || Math.abs(Date.now() / 1000 - Number(ts)) > MAX_SKEW_SECONDS)
    throw refused;
  if (decisionId > MAX_ID) throw refused;
  const [decision] = await db
    .select()
    .from(decisionRequest)
    .where(eq(decisionRequest.id, decisionId));
  const app = decision ? await slackAppForProject(decision.projectId) : null;
  if (
    !decision ||
    !app?.signingSecret ||
    app.slackTeamId !== teamId ||
    !signatureValid(app.signingSecret, raw, ts, signature)
  )
    throw refused;
  return decision;
}

// Slack takes 3 seconds for the answer, so the reply is not awaited.
function reply(responseUrl: string | undefined, body: Record<string, unknown>): void {
  let url: URL;
  try {
    url = new URL(responseUrl ?? '');
  } catch {
    return;
  }
  if (url.protocol !== 'https:' || url.hostname !== 'hooks.slack.com') return;
  fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(REPLY_TIMEOUT_MS),
  }).catch((err: unknown) => console.error('[slack] interactivity reply failed:', err));
}

const ephemeral = (text: string) => ({
  response_type: 'ephemeral',
  replace_original: false,
  text,
});

function answered(question: string, line: string) {
  // Escaped one character at a time, so the cut never splits an entity.
  let shown = '';
  let room = SLACK_SECTION_MAX - 1;
  for (const char of question) {
    const escaped = escapeMrkdwn(char);
    if (escaped.length > room) {
      shown += '…';
      break;
    }
    room -= escaped.length;
    shown += escaped;
  }
  return {
    replace_original: true,
    text: `${escapeMrkdwn(question)}\n${escapeMrkdwn(line)}`,
    blocks: [
      { type: 'section', text: { type: 'mrkdwn', text: shown } },
      { type: 'context', elements: [{ type: 'mrkdwn', text: escapeMrkdwn(line) }] },
    ],
  };
}

async function clickDecision(
  payload: SlackPayload,
  teamId: string,
  decision: DecisionRow,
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
  const option = decision.options[index];
  if (option === undefined) return respond(ephemeral('That option is no longer available.'));
  try {
    // The checks the answer route's guard makes on a session.
    await assertProjectWritable(decision.projectId, 'POST');
    await assertPermission(decision.projectId, { id: link.userId }, 'work_items', 'read');
    const done = await answerDecision(decision.id, link.userId, option);
    respond(answered(done.question, `Answered: ${done.answer}`));
  } catch (err) {
    if (!(err instanceof HttpError)) throw err;
    if (err.status !== 409) return respond(ephemeral(err.message));
    const [now] = await db
      .select({ status: decisionRequest.status, answer: decisionRequest.answer })
      .from(decisionRequest)
      .where(eq(decisionRequest.id, decision.id));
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
    // Anything but a decision button does nothing, so it needs no check: a link button
    // such as "Open Brief" is reported here too.
    const match =
      payload.type === 'block_actions'
        ? payload.actions
            ?.map((a) => DECISION_ACTION.exec(a.action_id ?? ''))
            .find((m) => m !== null)
        : undefined;
    if (!match) return { ok: true };
    const teamId = payload.team?.id ?? '';
    const decision = await verifiedDecision(body, headers, teamId, Number(match[1]));
    try {
      await clickDecision(payload, teamId, decision, Number(match[2]));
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
