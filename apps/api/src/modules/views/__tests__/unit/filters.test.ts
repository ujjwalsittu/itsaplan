import { describe, it, expect } from 'bun:test';
import type { IssueRow } from '#modules/issues/service';
import { applyFilters } from '#modules/views/filters';

const issue = (id: number, milestoneId: number | null) => ({ id, milestoneId }) as IssueRow;
const issues = [issue(1, 7), issue(2, 8), issue(3, null)];
const ids = (rows: IssueRow[]) => rows.map((r) => r.id);

function filter(op: 'is' | 'is_not', values: (number | null)[]) {
  return applyFilters(issues, { conditions: [{ field: 'milestone', op, values }] }, []);
}

describe('milestone filter', () => {
  it('matches a milestone by id', () => {
    expect(ids(filter('is', [7]))).toEqual([1]);
    expect(ids(filter('is_not', [7]))).toEqual([2, 3]);
  });

  it('matches issues without a milestone through null', () => {
    expect(ids(filter('is', [null]))).toEqual([3]);
  });

  it('supports is_set', () => {
    const set = applyFilters(
      issues,
      { conditions: [{ field: 'milestone', op: 'is_set', values: [] }] },
      [],
    );
    expect(ids(set)).toEqual([1, 2]);
  });
});
