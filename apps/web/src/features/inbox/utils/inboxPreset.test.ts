import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { actionPreset, isActionPreset } from './inboxPreset';

describe('actionPreset', () => {
  it('sets the action types, unread and unsnoozed', () => {
    assert.deepEqual(actionPreset({}), {
      types: ['mentioned', 'assigned', 'decision'],
      includeRead: false,
      includeSnoozed: false,
    });
  });

  it('keeps the action types the filter already has', () => {
    assert.deepEqual(actionPreset({ types: ['commented', 'mentioned'], from: 'u1' }), {
      types: ['mentioned'],
      from: 'u1',
      includeRead: false,
      includeSnoozed: false,
    });
  });

  it('falls back to all action types when none is left', () => {
    assert.deepEqual(actionPreset({ types: ['commented'] }).types, [
      'mentioned',
      'assigned',
      'decision',
    ]);
  });
});

describe('isActionPreset', () => {
  it('is true for the preset and its narrowed forms', () => {
    assert.equal(isActionPreset(actionPreset({})), true);
    assert.equal(isActionPreset(actionPreset({ types: ['mentioned'] })), true);
  });

  it('is false when read or snoozed rows are shown or a type is outside the preset', () => {
    assert.equal(isActionPreset({}), false);
    assert.equal(isActionPreset({ ...actionPreset({}), includeRead: true }), false);
    assert.equal(isActionPreset({ ...actionPreset({}), includeSnoozed: true }), false);
    assert.equal(isActionPreset({ ...actionPreset({}), types: ['commented'] }), false);
  });
});
