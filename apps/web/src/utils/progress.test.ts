import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { progressPercent, unfinishedCount } from './progress';

describe('progressPercent', () => {
  it('rounds the completed share of the deliverable work', () => {
    assert.equal(progressPercent({ completed: 1, canceled: 0, total: 3 }), 33);
    assert.equal(progressPercent({ completed: 2, canceled: 0, total: 3 }), 67);
  });

  it('leaves canceled issues out of the denominator', () => {
    assert.equal(progressPercent({ completed: 1, canceled: 1, total: 3 }), 50);
  });

  it('is 0 when nothing is deliverable', () => {
    assert.equal(progressPercent({ completed: 0, canceled: 0, total: 0 }), 0);
    assert.equal(progressPercent({ completed: 0, canceled: 2, total: 2 }), 0);
  });
});

describe('unfinishedCount', () => {
  it('counts issues that are neither completed nor canceled', () => {
    assert.equal(unfinishedCount({ completed: 2, canceled: 1, total: 5 }), 2);
  });
});
