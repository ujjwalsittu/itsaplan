import { describe, expect, it } from 'bun:test';
import type { BriefResponse } from '../../brief';
import { itemIdsIn, narrowBrief, summaryInput } from '../../brief-summary';

const issue = {
  id: 1,
  identifier: 'MKT-1',
  title: 'Launch page',
  projectId: 10,
  projectKey: 'MKT',
  stateType: 'started',
  columnName: 'In progress',
  priority: 'high',
  dueDate: '2026-11-30',
  milestoneId: null,
};

const brief: BriefResponse = {
  since: '2026-11-26T00:00:00.000Z',
  generatedAt: '2026-11-27T00:00:00.000Z',
  needsMe: [{ issue, why: 'assigned', decisionId: null, due: '2026-11-30', overdue: false }],
  blocked: [
    {
      issue: { ...issue, id: 2, identifier: 'MKT-2', title: 'Held' },
      reasons: [
        { kind: 'blocked_by', detail: '', since: '2026-11-20T00:00:00.000Z', hidden: true },
      ],
    },
  ],
  done: [
    {
      projectId: 10,
      projectKey: 'MKT',
      items: [
        {
          issue: { ...issue, id: 3, identifier: 'MKT-3', title: 'Shipped' },
          completedAt: '2026-11-26T12:00:00.000Z',
          by: { id: 'u1', name: 'Bot', isAgent: true },
        },
      ],
    },
  ],
  milestonesDue: [
    {
      id: 5,
      title: 'Beta',
      projectId: 10,
      projectKey: 'MKT',
      targetDate: '2026-12-01',
      open: 2,
      total: 3,
      assignedToMeOpen: 1,
    },
  ],
  projects: [],
};

describe('summaryInput', () => {
  it('carries only the brief items, by identifier, with no reason detail', () => {
    expect(summaryInput(brief)).toEqual({
      since: brief.since,
      now: brief.generatedAt,
      needsMe: [
        {
          id: 'MKT-1',
          title: 'Launch page',
          project: 'MKT',
          state: 'In progress',
          priority: 'high',
          why: 'assigned',
          due: '2026-11-30',
          overdue: false,
        },
      ],
      blocked: [
        {
          id: 'MKT-2',
          title: 'Held',
          project: 'MKT',
          reasons: [{ kind: 'blocked_by', since: '2026-11-20T00:00:00.000Z' }],
        },
      ],
      done: [
        {
          project: 'MKT',
          items: [
            {
              id: 'MKT-3',
              title: 'Shipped',
              completedAt: '2026-11-26T12:00:00.000Z',
              byAgent: true,
            },
          ],
        },
      ],
      milestonesDue: [
        {
          title: 'Beta',
          project: 'MKT',
          targetDate: '2026-12-01',
          open: 2,
          total: 3,
          openAssignedToReader: 1,
        },
      ],
    });
  });

  it('holds nothing the brief does not', () => {
    const empty = { ...brief, needsMe: [], blocked: [], done: [], milestonesDue: [] };
    expect(JSON.stringify(summaryInput(empty))).not.toContain('MKT');
  });
});

describe('itemIdsIn', () => {
  it('keeps each identifier the brief holds once, in order of appearance', () => {
    const text = 'MKT-3 shipped; MKT-1 next, then MKT-1 again. OPS-4 and mkt-2 are not items.';
    expect(itemIdsIn(text, brief)).toEqual(['MKT-3', 'MKT-1']);
  });
});

describe('narrowBrief', () => {
  it('drops every item outside the given projects', () => {
    const other = { ...issue, id: 9, identifier: 'MKT-9', projectId: 20 };
    const wide: BriefResponse = {
      ...brief,
      needsMe: [...brief.needsMe, { ...brief.needsMe[0], issue: other }],
      milestonesDue: [...brief.milestonesDue, { ...brief.milestonesDue[0], id: 6, projectId: 20 }],
    };
    expect(narrowBrief(wide, [10])).toEqual(brief);
    expect(summaryInput(narrowBrief(wide, [20])).blocked).toEqual([]);
  });
});
