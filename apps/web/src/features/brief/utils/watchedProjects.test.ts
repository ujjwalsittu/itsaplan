import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MAX_WATCHED_PROJECTS, watchedProjectIds } from './watchedProjects';

describe('watchedProjectIds', () => {
  it('keeps at most the cap', () => {
    const ids = Array.from({ length: MAX_WATCHED_PROJECTS + 5 }, (_, i) => i + 1);
    assert.deepEqual(watchedProjectIds(ids), ids.slice(0, MAX_WATCHED_PROJECTS));
  });

  it('keeps a shorter list whole', () => {
    assert.deepEqual(watchedProjectIds([3, 4]), [3, 4]);
  });
});
