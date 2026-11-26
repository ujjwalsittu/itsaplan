import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MODULE_STATUS_ORDER, moduleStatusTone } from './moduleStatus';

describe('moduleStatusTone', () => {
  it('gives each status its own color', () => {
    const tones = MODULE_STATUS_ORDER.map(moduleStatusTone);
    assert.equal(new Set(tones).size, MODULE_STATUS_ORDER.length);
    assert.ok(tones.every((c) => /^#[0-9a-f]{6}$/.test(c)));
  });

  it('lists every status once, from backlog to canceled', () => {
    assert.deepEqual(MODULE_STATUS_ORDER, [
      'backlog',
      'planned',
      'in_progress',
      'paused',
      'completed',
      'canceled',
    ]);
  });
});
