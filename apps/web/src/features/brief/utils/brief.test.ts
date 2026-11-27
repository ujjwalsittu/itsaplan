import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { linkifyIdentifiers } from './brief';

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
