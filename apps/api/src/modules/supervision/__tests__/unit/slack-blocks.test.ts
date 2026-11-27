import { describe, expect, it } from 'bun:test';
import type { BriefResponse, MilestoneDueRow } from '../../brief';
import { briefBlocks, milestoneAlertBlocks } from '../../slack-digest';

const ref = (id: number, title: string) => ({
  id,
  identifier: `MKT-${id}`,
  title,
  projectId: 10,
  projectKey: 'MKT',
  stateType: 'started',
  columnName: 'In progress',
  priority: null,
  dueDate: null,
  milestoneId: null,
});

const empty: BriefResponse = {
  since: '2026-11-26T09:00:00.000Z',
  generatedAt: '2026-11-27T09:00:00.000Z',
  needsMe: [],
  blocked: [],
  done: [],
  milestonesDue: [],
  projects: [],
};

const milestone = (title: string, targetDate: string): MilestoneDueRow => ({
  id: title.length,
  title,
  projectId: 1,
  projectKey: 'MKT',
  targetDate,
  open: 2,
  total: 5,
  assignedToMeOpen: 1,
});

const text = (message: { blocks: unknown[] } | null) => JSON.stringify(message?.blocks);

describe('briefBlocks', () => {
  it('is null for an empty brief, even with project health', () => {
    expect(briefBlocks({ ...empty, projects: [{} as never] }, 'https://plan.test')).toBeNull();
  });

  it('counts each section, shows the top five, and links the Brief', () => {
    const needsMe = Array.from({ length: 7 }, (_, i) => ({
      issue: ref(i + 1, `Task <${i + 1}>`),
      why: 'assigned' as const,
      decisionId: null,
      due: '2026-11-20',
      overdue: i === 0,
    }));
    const message = briefBlocks(
      {
        ...empty,
        needsMe,
        blocked: [{ issue: ref(20, 'Stuck'), reasons: [] }],
        done: [
          {
            projectId: 10,
            projectKey: 'MKT',
            items: [{ issue: ref(30, 'Shipped'), completedAt: '2026-11-27T08:00:00Z', by: null }],
          },
        ],
        milestonesDue: [milestone('Beta', '2026-11-28')],
      },
      'https://plan.test',
    )!;

    expect(message.text).toBe('7 need you · 1 blocked · 1 done · 1 milestones due');
    const blocks = text(message);
    expect(blocks).toContain('*Needs you*');
    expect(blocks).toContain('MKT-5');
    expect(blocks).not.toContain('MKT-6');
    expect(blocks).toContain('and 2 more');
    expect(blocks).toContain('Task &lt;1&gt; (overdue)');
    expect(blocks).toContain('*Blocked*');
    expect(blocks).toContain('*Done since you last looked*');
    expect(blocks).toContain('*Milestones due*');
    expect(blocks).toContain('https://plan.test/brief');
  });

  it('leaves the button out when the web address is unknown', () => {
    const message = briefBlocks({ ...empty, blocked: [{ issue: ref(1, 'A'), reasons: [] }] }, '');
    expect(text(message)).not.toContain('button');
  });
});

describe('milestoneAlertBlocks', () => {
  it('lists milestones due today, tomorrow or overdue, at most five', () => {
    const rows = [
      milestone('Old', '2026-11-25'),
      milestone('Today', '2026-11-27'),
      milestone('Tomorrow', '2026-11-28'),
      milestone('Later', '2026-11-29'),
      ...['A', 'B', 'C', 'D'].map((t) => milestone(t, '2026-11-26')),
    ];

    const blocks = text(milestoneAlertBlocks(rows, '2026-11-27', 'https://plan.test'));

    expect(blocks).toContain('*Old* (MKT) overdue by 2 days: 2 of 5 open, 1 yours');
    expect(blocks).toContain('*Today* (MKT) due today');
    expect(blocks).toContain('*Tomorrow* (MKT) due tomorrow');
    expect(blocks).toContain('*A* (MKT) overdue by 1 day:');
    expect(blocks).not.toContain('Later');
    expect(blocks).not.toContain('*D*');
    expect(blocks).toContain('and 2 more');
  });

  it('is null when nothing is due by tomorrow', () => {
    expect(milestoneAlertBlocks([milestone('Later', '2026-11-29')], '2026-11-27', '')).toBeNull();
  });
});
