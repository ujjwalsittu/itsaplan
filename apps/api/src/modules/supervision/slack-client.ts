// The Slack Web API calls the api makes itself, for the daily DMs. The rules match the
// worker's sendSlack: Slack answers a failure with ok:false and a code, and only its own
// outages and rate limits are worth another try.

const SLACK_TRANSIENT = new Set([
  'ratelimited',
  'internal_error',
  'fatal_error',
  'service_unavailable',
  'request_timeout',
]);

export type SlackResult = { ok: true } | { ok: false; retryable: boolean; error: string };

export type PostSlack = (
  botToken: string,
  method: string,
  body: Record<string, unknown>,
) => Promise<SlackResult>;

export const postSlack: PostSlack = async (botToken, method, body) => {
  let res: Response;
  try {
    res = await fetch(`https://slack.com/api/${method}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${botToken}`,
        'content-type': 'application/json; charset=utf-8',
      },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify(body),
    });
  } catch (err) {
    return {
      ok: false,
      retryable: true,
      error: err instanceof Error ? err.message : 'slack request failed',
    };
  }
  if (!res.ok) {
    return {
      ok: false,
      retryable: res.status === 429 || res.status >= 500,
      error: `Slack ${method} HTTP ${res.status}`,
    };
  }
  const answer = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  if (answer.ok) return { ok: true };
  const code = answer.error ?? 'unknown_error';
  return { ok: false, retryable: SLACK_TRANSIENT.has(code), error: `Slack ${method}: ${code}` };
};
