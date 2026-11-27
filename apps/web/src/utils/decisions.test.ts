import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { decisionAnswerMode } from './decisions';

describe('decisionAnswerMode', () => {
  it('uses buttons when there are options and a text box otherwise', () => {
    assert.equal(decisionAnswerMode(['Yes', 'No']), 'options');
    assert.equal(decisionAnswerMode([]), 'text');
  });
});
