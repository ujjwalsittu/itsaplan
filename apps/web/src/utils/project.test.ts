import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Assignee, ProjectDetail } from '@/lib/api/endpoints/projects';
import { EMPTY_FILTER_SET } from '@/utils/filters';
import type { Issue } from '@/lib/api/endpoints/issues';
import {
  assignableMembers,
  buildGroups,
  groupIssues,
  showsIssueTwice,
  hasEpicType,
  newIssueInput,
  type GroupLabels,
} from './project';

const me = { kind: 'member', userId: 'me', name: 'Me', canAssign: true } as Assignee;
const activePeer = { kind: 'member', userId: 'peer', name: 'Peer', canAssign: true } as Assignee;
const departed = { kind: 'member', userId: 'ex', name: 'Departed', canAssign: false } as Assignee;
const departedIdle = {
  kind: 'member',
  userId: 'ex-idle',
  name: 'Departed Idle',
  canAssign: false,
} as Assignee;
const agent = { kind: 'agent', userId: 'bot', name: 'Bot', canAssign: true } as Assignee;

const project = {
  columns: [{ id: 10 }, { id: 11 }],
  issueTypes: [
    { id: 1, isDefault: false },
    { id: 2, isDefault: true },
  ],
  plannedCycles: [{ id: 5 }],
  assignees: [me, activePeer, departed, departedIdle, agent],
  issues: [{ id: 1, assigneeUserId: 'ex' }],
} as unknown as ProjectDetail;

const labels: GroupLabels = {
  noAssignee: 'No assignee',
  noDelegate: 'No delegate',
  noPriority: 'No priority',
  noType: 'No type',
  noInitiative: 'No initiative',
  noCycle: 'No cycle',
  noMilestone: 'No milestone',
  noModule: 'No module',
  noMember: 'Not set',
  priority: (v) => v,
};

describe('assignableMembers', () => {
  it('keeps active members and leaves out deactivated accounts and agents', () => {
    assert.deepEqual(
      assignableMembers(project.assignees).map((a) => a.userId),
      ['me', 'peer'],
    );
  });
});

describe('newIssueInput', () => {
  it('fills what the defaults leave out', () => {
    const input = newIssueInput(project, { title: 'A' }, 'me');
    assert.equal(input.columnId, 10);
    assert.equal(input.typeId, 2);
    assert.equal(input.assigneeUserId, 'me');
    assert.equal(input.cycleId, null);
  });

  it('keeps an explicit "none" and drops a cycle that is not planned', () => {
    const input = newIssueInput(project, { typeId: null, assigneeUserId: null, cycleId: 9 }, 'me');
    assert.equal(input.typeId, null);
    assert.equal(input.assigneeUserId, null);
    assert.equal(input.cycleId, null);
    assert.equal(newIssueInput(project, { cycleId: 5 }, 'me').cycleId, 5);
  });

  it('drops a default assignee whose account is deactivated', () => {
    assert.equal(newIssueInput(project, { assigneeUserId: 'ex' }, 'me').assigneeUserId, null);
    assert.equal(newIssueInput(project, { assigneeUserId: 'peer' }, 'me').assigneeUserId, 'peer');
  });

  it('assigns nobody when the user is not a member', () => {
    assert.equal(newIssueInput(project, {}, 'guest').assigneeUserId, null);
    assert.equal(newIssueInput(project, {}, null).assigneeUserId, null);
  });
});

describe('buildGroups by assignee', () => {
  it('keeps a read-only lane for a deactivated member who still holds an issue, and drops one who holds none', () => {
    const groups = buildGroups(project, 'assignee', labels, EMPTY_FILTER_SET);
    assert.deepEqual(
      groups.map((g) => ({ key: g.key, droppable: g.assign !== null })),
      [
        { key: 'ame', droppable: true },
        { key: 'apeer', droppable: true },
        { key: 'aex', droppable: false },
        { key: 'a-none', droppable: true },
      ],
    );
  });
});

describe('hasEpicType', () => {
  it('is true when at least one issue type is an epic', () => {
    assert.equal(hasEpicType([{ isEpic: false }, { isEpic: true }]), true);
  });

  it('is false with no epic type or no types', () => {
    assert.equal(hasEpicType([{ isEpic: false }]), false);
    assert.equal(hasEpicType([]), false);
  });
});

describe('grouping by milestone and module', () => {
  const issues = [
    { id: 1, milestone: { id: 7, title: 'Beta', targetDate: '2026-12-01' }, modules: [] },
    {
      id: 2,
      milestone: null,
      modules: [
        { id: 3, name: 'Auth' },
        { id: 4, name: 'Billing' },
      ],
    },
    {
      id: 3,
      milestone: { id: 8, title: 'Alpha', targetDate: '2026-11-01' },
      modules: [{ id: 4, name: 'Billing' }],
    },
  ] as unknown as Issue[];
  const withIssues = { ...project, issues } as unknown as ProjectDetail;

  it('makes a milestone lane per linked milestone, earliest target first, after "No milestone"', () => {
    const groups = buildGroups(withIssues, 'milestone', labels, EMPTY_FILTER_SET);
    assert.deepEqual(
      groups.map((g) => g.key),
      ['m-none', 'm8', 'm7'],
    );
    assert.deepEqual(groups[1].assign?.patch, { milestoneId: 8 });
    assert.equal(groupIssues(groups, issues, 'milestone').get('m7')?.[0].id, 1);
  });

  it('puts an issue in the lane of each of its modules, or in "No module"', () => {
    const groups = buildGroups(withIssues, 'module', labels, EMPTY_FILTER_SET);
    assert.deepEqual(
      groups.map((g) => g.key),
      ['o-none', 'o3', 'o4'],
    );
    const by = groupIssues(groups, issues, 'module');
    assert.deepEqual(
      by.get('o-none')?.map((i) => i.id),
      [1],
    );
    assert.deepEqual(
      by.get('o3')?.map((i) => i.id),
      [2],
    );
    assert.deepEqual(
      by.get('o4')?.map((i) => i.id),
      [2, 3],
    );
  });
});

describe('showsIssueTwice', () => {
  it('is true when the group or an active subgroup is module', () => {
    assert.equal(showsIssueTwice('module', 'none'), true);
    assert.equal(showsIssueTwice('status', 'module'), true);
    assert.equal(showsIssueTwice('none', 'module'), false);
    assert.equal(showsIssueTwice('status', 'milestone'), false);
  });
});
