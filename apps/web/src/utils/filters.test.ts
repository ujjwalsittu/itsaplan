import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { BoardIssue } from '@/lib/api/endpoints/issues';
import type { ProjectDetail } from '@/lib/api/endpoints/projects';
import { applyFilters, type FilterSet } from '@/utils/filters';

const project = { columns: [] } as unknown as ProjectDetail;
const issue = (id: number, waiting: BoardIssue['waiting']) =>
  ({ id, waiting }) as unknown as BoardIssue;
const issues = [issue(1, { name: null, text: 'Legal' }), issue(2, null)];

const run = (op: 'is' | 'is_not', value: boolean) => {
  const set: FilterSet = {
    conditions: [{ id: 'c', field: 'waiting', op, values: [value] }],
  };
  return applyFilters(issues, set, project).map((i) => i.id);
};

describe('waiting filter', () => {
  it('keeps the issues that wait on someone, or the ones that do not', () => {
    assert.deepEqual(run('is', true), [1]);
    assert.deepEqual(run('is', false), [2]);
    assert.deepEqual(run('is_not', true), [2]);
  });
});
