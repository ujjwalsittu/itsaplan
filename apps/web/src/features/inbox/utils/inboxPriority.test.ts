import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { withPriority } from './inboxPriority';

describe('withPriority', () => {
  it('keeps only the action types when switching to needs action', () => {
    assert.deepEqual(withPriority({ types: ['commented', 'mentioned'] }, 'action'), {
      types: ['mentioned'],
      priority: 'action',
    });
  });

  it('drops the type filter when no action type is left', () => {
    assert.deepEqual(withPriority({ types: ['commented'] }, 'action'), {
      types: undefined,
      priority: 'action',
    });
  });

  it('leaves the filters alone when switching back to all', () => {
    assert.deepEqual(withPriority({ types: ['mentioned'], priority: 'action' }, undefined), {
      types: ['mentioned'],
      priority: undefined,
    });
  });
});
