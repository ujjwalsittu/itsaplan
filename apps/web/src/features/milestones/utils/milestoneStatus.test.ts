import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { milestoneStatusTone } from './milestoneStatus';

describe('milestoneStatusTone', () => {
  it('gives each status its own color', () => {
    const tones = (['upcoming', 'overdue', 'completed'] as const).map(milestoneStatusTone);
    assert.equal(new Set(tones).size, 3);
    assert.ok(tones.every((c) => /^#[0-9a-f]{6}$/.test(c)));
  });
});
