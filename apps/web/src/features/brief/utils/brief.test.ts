import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dueLabel, healthTone, linkifyIdentifiers } from './brief';

describe('linkifyIdentifiers', () => {
  it('links only identifiers that are in the item list', () => {
    assert.deepEqual(linkifyIdentifiers('Check MKT-4 and ABC-9 now.', ['MKT-4']), [
      { text: 'Check ' },
      { identifier: 'MKT-4' },
      { text: ' and ABC-9 now.' },
    ]);
  });

  it('returns one text segment when nothing matches', () => {
    assert.deepEqual(linkifyIdentifiers('Nothing here', ['MKT-4']), [{ text: 'Nothing here' }]);
    assert.deepEqual(linkifyIdentifiers('', []), []);
  });

  it('handles an identifier at the start and the end', () => {
    assert.deepEqual(linkifyIdentifiers('MKT-1 and MKT-2', ['MKT-1', 'MKT-2']), [
      { identifier: 'MKT-1' },
      { text: ' and ' },
      { identifier: 'MKT-2' },
    ]);
  });
});

describe('healthTone', () => {
  it('maps each health to a tone', () => {
    assert.equal(healthTone('on_track'), 'good');
    assert.equal(healthTone('at_risk'), 'warn');
    assert.equal(healthTone('off_track'), 'bad');
  });
});

describe('dueLabel', () => {
  it('is overdue before today, today on the day, upcoming after, and null without a date', () => {
    assert.deepEqual(dueLabel('2026-11-26', '2026-11-27'), { kind: 'overdue', date: '2026-11-26' });
    assert.deepEqual(dueLabel('2026-11-27', '2026-11-27'), { kind: 'today', date: '2026-11-27' });
    assert.deepEqual(dueLabel('2026-12-01', '2026-11-27'), {
      kind: 'upcoming',
      date: '2026-12-01',
    });
    assert.equal(dueLabel(null, '2026-11-27'), null);
  });

  it('compares the date part of a timestamp', () => {
    assert.equal(dueLabel('2026-11-26T22:00:00Z', '2026-11-27')?.kind, 'overdue');
  });
});
