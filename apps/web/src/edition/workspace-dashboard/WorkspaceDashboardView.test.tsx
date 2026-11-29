import assert from 'node:assert/strict';
import { it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import common from '../../../messages/en/common.json';
import display from '../../../messages/en/display.json';
import sections from '../../../messages/en/sections.json';
import edition from '../messages/en.json';
import type { WorkspaceDashboard } from './workspaceDashboard.service';
import WorkspaceDashboardView from './WorkspaceDashboardView';

const days = (value: number) => [
  { day: '2026-11-28', value: 0 },
  { day: '2026-11-29', value },
];

const data: WorkspaceDashboard = {
  from: '2026-10-30T00:00:00Z',
  to: '2026-11-29T00:00:00Z',
  summary: { teams: 2, projects: 3, people: 7, agents: 1, openIssues: 12, storageBytes: 2048 },
  agents: {
    runsPerDay: days(4).map((d) => ({ day: d.day, runs: d.value })),
    top: [{ agentId: 1, name: 'Scout', runs: 4 }],
  },
  schedules: [
    {
      scheduleId: 1,
      name: 'Daily triage',
      agentId: 1,
      agentName: 'Scout',
      projectId: 1,
      projectKey: 'MKT',
      projectName: 'Marketing',
      nextRunAt: '2026-11-30T09:00:00Z',
    },
  ],
  time: {
    minutesPerDay: days(90).map((d) => ({ day: d.day, minutes: d.value })),
    top: [{ userId: 'u1', name: 'Ada', minutes: 90 }],
  },
  flow: {
    created: 5,
    completed: 2,
    openByState: [
      { stateType: 'backlog', count: 3 },
      { stateType: 'unstarted', count: 4 },
      { stateType: 'started', count: 5 },
    ],
  },
  projects: [
    {
      projectId: 1,
      key: 'MKT',
      name: 'Marketing',
      teamId: 1,
      activity: 6,
      openIssues: 7,
      health: 'at_risk',
    },
  ],
  teams: [{ teamId: 1, name: 'Growth', activity: 6, projects: 2, members: 4, openIssues: 7 }],
};

function markup(dashboard: WorkspaceDashboard) {
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale="en"
      messages={{ common, display, sections, edition }}
      timeZone="UTC"
    >
      <WorkspaceDashboardView data={dashboard} />
    </NextIntlClientProvider>,
  );
}

it('renders the figures of the workspace', () => {
  const html = markup(data);
  for (const text of [
    'Daily triage',
    'Scout · Marketing',
    'Ada',
    '1h 30m',
    'MKT · Marketing',
    '6 changes · 7 open',
    'At risk',
    'Growth',
    '2 projects · 4 members',
    '2 KB',
    'Backlog',
  ]) {
    assert.ok(html.includes(text), `missing ${text}`);
  }
});

it('says so where a block has nothing to show', () => {
  const html = markup({
    ...data,
    summary: { ...data.summary, storageBytes: null },
    agents: { ...data.agents, top: [] },
    schedules: [],
    time: { ...data.time, top: [] },
    projects: [],
    teams: [],
  });
  for (const text of [
    'No agent runs in this period',
    'No scheduled runs',
    'No time logged in this period',
    'No project activity in this period',
    'No team activity in this period',
  ]) {
    assert.ok(html.includes(text), `missing ${text}`);
  }
});
