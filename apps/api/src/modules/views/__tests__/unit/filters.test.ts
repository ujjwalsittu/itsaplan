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

describe('module filter', () => {
  const inModules = (id: number, moduleIds: number[]) => ({ id, moduleIds }) as IssueRow;
  const rows = [inModules(1, [4]), inModules(2, [4, 5]), inModules(3, [])];
  const run = (op: 'is' | 'is_not', values: (number | null)[]) =>
    ids(applyFilters(rows, { conditions: [{ field: 'module', op, values }] }, []));

  it('matches an issue that is in any chosen module', () => {
    expect(run('is', [5])).toEqual([2]);
    expect(run('is', [4])).toEqual([1, 2]);
  });

  it('matches issues in no module through null', () => {
    expect(run('is', [null])).toEqual([3]);
    expect(run('is_not', [null])).toEqual([1, 2]);
  });
});

describe('waiting filter', () => {
  const rows = [
    { id: 1, waiting: { name: null, text: 'Legal' } },
    { id: 2, waiting: null },
  ] as (IssueRow & { waiting: { name: string | null; text: string } | null })[];
  const run = (op: 'is' | 'is_not', values: boolean[]) =>
    ids(applyFilters(rows, { conditions: [{ field: 'waiting', op, values }] }, []));

  it('matches the issues that wait on someone', () => {
    expect(run('is', [true])).toEqual([1]);
    expect(run('is', [false])).toEqual([2]);
    expect(run('is_not', [true])).toEqual([2]);
  });
});
