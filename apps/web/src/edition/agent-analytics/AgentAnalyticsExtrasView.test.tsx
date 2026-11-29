import assert from 'node:assert/strict';
import { it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import agentAnalytics from '../../../messages/en/agentAnalytics.json';
import issue from '../../../messages/en/issue.json';
import edition from '../messages/en.json';
import type { AgentAnalyticsExtras } from './agentAnalyticsExtras.service';
import AgentAnalyticsExtrasView from './AgentAnalyticsExtrasView';

const data: AgentAnalyticsExtras = {
  from: '2026-10-30T00:00:00Z',
  to: '2026-11-29T00:00:00Z',
  byPerson: [{ userId: 'u1', name: 'Ada', runs: 3, inputTokens: 1200, outputTokens: 0, cost: 0.3 }],
  byTrigger: [
    { trigger: 'mention', runs: 2, cost: 0.25 },
    { trigger: 'chat', runs: 1, cost: null },
  ],
  bySchedule: [{ scheduleId: 1, name: 'Daily triage', runs: 4, failures: 1, cost: 0.1 }],
  tools: [
    { tool: 'create_issue', calls: 3, failures: 0 },
    { tool: 'search_issues', calls: 1, failures: 1 },
  ],
  runTime: [{ day: '2026-11-28T00:00:00.000Z', medianMs: 4000, p95Ms: 5800 }],
};

function markup(extras: AgentAnalyticsExtras) {
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale="en"
      messages={{ agentAnalytics, issue, edition }}
      timeZone="UTC"
    >
      <AgentAnalyticsExtrasView data={extras} />
    </NextIntlClientProvider>,
  );
}

it('renders the five panels with their figures', () => {
  const html = markup(data);
  for (const text of [
    'By person',
    'By trigger',
    'By schedule',
    'Tools',
    'Run time',
    'Ada · 3 runs',
    'Mention · 2 runs',
    'Chat · 1 run',
    'Daily triage · 4 runs · 1 failed',
    'create_issue',
    'search_issues · 1 failed',
    '$0.25',
  ]) {
    assert.ok(html.includes(text), `missing ${text}`);
  }
  assert.ok(!html.includes('By workflow'));
});

it('says so where a panel has nothing to show', () => {
  const html = markup({
    ...data,
    byPerson: [],
    byTrigger: [],
    bySchedule: [],
    tools: [],
    runTime: [],
  });
  for (const text of [
    'No runs started by a person in this period',
    'No agent runs in this period',
    'No scheduled runs in this period',
    'No tool calls in this period',
    'No finished runs in this period',
  ]) {
    assert.ok(html.includes(text), `missing ${text}`);
  }
});
