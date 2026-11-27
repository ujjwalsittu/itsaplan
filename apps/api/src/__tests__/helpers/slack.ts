import { expect } from 'bun:test';
import type { Api } from './app';

// A stand-in for Slack: auth.test names the Slack workspace of a bot token, the token
// endpoint confirms an account link, and every call is recorded.

export interface SlackCall {
  url: string;
  body: unknown;
}

const realFetch = globalThis.fetch;

export const SLACK_BOTS: Record<string, Record<string, unknown>> = {
  'xoxb-instance': { ok: true, bot_id: 'B1', team_id: 'T1', team: 'Acme' },
  'xoxb-own': { ok: true, bot_id: 'B2', team_id: 'T2', team: 'Acme Labs' },
  // A second app in the instance app's Slack workspace, as another tenant may install.
  'xoxb-other': { ok: true, bot_id: 'B3', team_id: 'T1', team: 'Acme' },
};

export const SLACK_APP = { botToken: 'xoxb-instance', clientId: '1.2', clientSecret: 'secret' };

export function stubSlack(): { calls: SlackCall[]; restore: () => void } {
  const calls: SlackCall[] = [];
  let claims: Record<string, unknown> = {};
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    // Anywhere else, a reply to a message's response_url included, is recorded, never sent.
    if (!url.startsWith('https://slack.com/api/')) {
      calls.push({ url, body: JSON.parse(String(init?.body)) });
      return Response.json({ ok: true });
    }
    const method = url.slice('https://slack.com/api/'.length);
    if (method === 'auth.test') {
      const token = new Headers(init?.headers).get('authorization')!.slice('Bearer '.length);
      return Response.json(SLACK_BOTS[token] ?? { ok: false, error: 'invalid_auth' });
    }
    if (method === 'openid.connect.token') {
      const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
      const form = init?.body as URLSearchParams;
      claims = JSON.parse(form.get('code')!);
      return Response.json({ ok: true, id_token: `${part({})}.${part(claims)}.sig` });
    }
    calls.push({ url, body: init?.body });
    return Response.json({ ok: true });
  }) as typeof fetch;
  return { calls, restore: () => (globalThis.fetch = realFetch) };
}

// Connects the session user's Slack account through Sign in with Slack.
export async function linkSlack(api: Api, slackUserId: string, slackTeamId = 'T1') {
  const start = await api.slack.accounts({ slackTeamId }).link.post();
  expect(start.status).toBe(200);
  const url = new URL(start.data!.url);
  const nonce = url.searchParams.get('nonce')!;
  const code = JSON.stringify({
    aud: url.searchParams.get('client_id'),
    nonce,
    'https://slack.com/user_id': slackUserId,
    'https://slack.com/team_id': slackTeamId,
  });
  const done = await api.slack.accounts.complete.post({ code, state: nonce });
  expect(done.status).toBe(204);
}
