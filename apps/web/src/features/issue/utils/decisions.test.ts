import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Decision } from '@/lib/api/endpoints/supervision';
import {
  canAnswerDecision,
  canWithdrawDecision,
  cleanOptions,
  decisionAnswerMode,
  sortDecisions,
} from './decisions';

const decision = (patch: Partial<Decision>): Decision => ({
  id: 1,
  projectId: 1,
  issue: {} as Decision['issue'],
  askedUserId: 'asked',
  askedByUserId: 'asker',
  question: 'Ship it?',
  options: [],
  status: 'open',
  answer: '',
  answeredByUserId: null,
  answeredAt: null,
  createdAt: '2026-01-01T00:00:00Z',
  ...patch,
});

describe('decisionAnswerMode', () => {
  it('uses buttons when there are options and a text box otherwise', () => {
    assert.equal(decisionAnswerMode(['Yes', 'No']), 'options');
    assert.equal(decisionAnswerMode([]), 'text');
  });
});

describe('canAnswerDecision', () => {
  it('lets only the asked person answer an open decision', () => {
    assert.equal(canAnswerDecision(decision({}), 'asked'), true);
    assert.equal(canAnswerDecision(decision({}), 'asker'), false);
    assert.equal(canAnswerDecision(decision({ status: 'answered' }), 'asked'), false);
    assert.equal(canAnswerDecision(decision({}), null), false);
  });
});

describe('canWithdrawDecision', () => {
  it('lets the asker or the asked person withdraw an open decision', () => {
    assert.equal(canWithdrawDecision(decision({}), 'asker'), true);
    assert.equal(canWithdrawDecision(decision({}), 'asked'), true);
    assert.equal(canWithdrawDecision(decision({}), 'other'), false);
    assert.equal(canWithdrawDecision(decision({ status: 'withdrawn' }), 'asker'), false);
  });
});

describe('sortDecisions', () => {
  it('puts open decisions first, newest first within a group', () => {
    const sorted = sortDecisions([
      decision({ id: 1, status: 'answered', createdAt: '2026-03-01T00:00:00Z' }),
      decision({ id: 2, createdAt: '2026-01-01T00:00:00Z' }),
      decision({ id: 3, createdAt: '2026-02-01T00:00:00Z' }),
    ]);
    assert.deepEqual(
      sorted.map((d) => d.id),
      [3, 2, 1],
    );
  });
});

describe('cleanOptions', () => {
  it('trims rows and drops blank ones', () => {
    assert.deepEqual(cleanOptions([' Yes ', '', '  ', 'No']), ['Yes', 'No']);
  });
});
