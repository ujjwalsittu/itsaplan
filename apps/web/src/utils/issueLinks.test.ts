import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Column, StateType } from '@/lib/api/endpoints/columns';
import type { BoardIssue, Issue, IssueLinkRef } from '@/lib/api/endpoints/issues';
import type { IssueLink } from '@/lib/api/endpoints/issues';
import { inverseRelation, isBlocked, linkRelation, storedKind } from './issueLinks';

const columns = (['started', 'completed', 'canceled'] as StateType[]).map(
  (stateType, i) => ({ id: i + 1, stateType }) as Column,
);
const columnById = new Map(columns.map((column) => [column.id, column]));
const [started, completed, canceled] = columns;

const issue = (id: number, columnId: number, links: IssueLinkRef[] = []) =>
  ({ id, columnId, links }) as unknown as BoardIssue;

function blockedBy(blockerColumn: Column | null) {
  const blocker = issue(2, blockerColumn?.id ?? 0);
  const issueById = new Map<number, Issue>(blockerColumn ? [[2, blocker]] : []);
  const card = issue(1, started.id, [{ id: 9, relation: 'blocked_by', issueId: 2 }]);
  return isBlocked(card, issueById, columnById);
}

describe('isBlocked', () => {
  it('holds while the blocker is open', () => {
    assert.equal(blockedBy(started), true);
  });

  it('lets go once the blocker is completed or canceled', () => {
    assert.equal(blockedBy(completed), false);
    assert.equal(blockedBy(canceled), false);
  });

  it('holds for a blocker the board cannot find, since the relation stands', () => {
    assert.equal(blockedBy(null), true);
  });

  it('ignores the relations that do not block the issue', () => {
    const other = issue(2, started.id);
    const card = issue(1, started.id, [
      { id: 9, relation: 'blocks', issueId: 2 },
      { id: 10, relation: 'relates', issueId: 2 },
    ]);
    assert.equal(isBlocked(card, new Map([[2, other]]), columnById), false);
  });
});

describe('dependency relations', () => {
  it('reads a stored dependency from both ends', () => {
    const row = { kind: 'start_before', direction: 'outward' } as IssueLink;
    assert.equal(linkRelation(row), 'start_before');
    assert.equal(linkRelation({ ...row, direction: 'inward' }), 'start_after');
    const finish = { kind: 'finish_before', direction: 'inward' } as IssueLink;
    assert.equal(linkRelation(finish), 'finish_after');
  });

  it('inverts and stores the four readings', () => {
    assert.equal(inverseRelation('start_after'), 'start_before');
    assert.equal(inverseRelation('finish_before'), 'finish_after');
    assert.equal(storedKind('start_after'), 'start_before');
    assert.equal(storedKind('finish_after'), 'finish_before');
  });
});
