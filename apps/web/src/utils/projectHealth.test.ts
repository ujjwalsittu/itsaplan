import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { finishVsTarget, healthTone } from './projectHealth';

describe('healthTone', () => {
  it('maps each health to a tone', () => {
    assert.equal(healthTone('on_track'), 'good');
    assert.equal(healthTone('at_risk'), 'warn');
    assert.equal(healthTone('off_track'), 'bad');
  });
});

describe('finishVsTarget', () => {
  it('is late when the predicted finish is after the target', () => {
    assert.equal(finishVsTarget('2026-12-05', '2026-12-01'), 'late');
  });

  it('is early when the predicted finish is before the target', () => {
    assert.equal(finishVsTarget('2026-11-20', '2026-12-01'), 'early');
  });

  it('is null on the target day and when either date is missing', () => {
    assert.equal(finishVsTarget('2026-12-01', '2026-12-01'), null);
    assert.equal(finishVsTarget(null, '2026-12-01'), null);
    assert.equal(finishVsTarget('2026-12-01', null), null);
  });

  it('compares the date part of a timestamp', () => {
    assert.equal(finishVsTarget('2026-12-01T23:00:00Z', '2026-12-01'), null);
  });
});
