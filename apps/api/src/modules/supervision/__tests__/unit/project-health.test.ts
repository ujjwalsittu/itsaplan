import { describe, expect, it } from 'bun:test';
import { excerpt, predictFinish, projectHealth } from '../../project-health';
import { localDate } from '../../service';

describe('predictFinish', () => {
  const today = '2026-11-27';

  it('is null when nothing was finished in 14 days', () => {
    expect(predictFinish({ open: 5, done14: 0, today })).toBeNull();
    expect(predictFinish({ open: 0, done14: 0, today })).toBeNull();
  });

  it('is today when nothing is open', () => {
    expect(predictFinish({ open: 0, done14: 3, today })).toBe(today);
  });

  it('adds open * 14 / done14 days, rounded up', () => {
    expect(predictFinish({ open: 7, done14: 7, today })).toBe('2026-12-11');
    expect(predictFinish({ open: 1, done14: 3, today })).toBe('2026-12-02');
    expect(predictFinish({ open: 3, done14: 28, today })).toBe('2026-11-29');
  });

  it('crosses a year end', () => {
    expect(predictFinish({ open: 10, done14: 10, today: '2026-12-25' })).toBe('2027-01-08');
  });
});

describe('projectHealth', () => {
  it('uses the latest update when there is one', () => {
    expect(
      projectHealth({
        latestUpdateHealth: 'off_track',
        predictedFinish: '2026-01-01',
        target: '2026-12-01',
      }),
    ).toBe('off_track');
  });

  it('is at_risk when the predicted finish is after the target', () => {
    expect(
      projectHealth({
        latestUpdateHealth: null,
        predictedFinish: '2026-12-02',
        target: '2026-12-01',
      }),
    ).toBe('at_risk');
  });

  it('is on_track on the target day, before it, or without a prediction or target', () => {
    const base = { latestUpdateHealth: null };
    expect(projectHealth({ ...base, predictedFinish: '2026-12-01', target: '2026-12-01' })).toBe(
      'on_track',
    );
    expect(projectHealth({ ...base, predictedFinish: null, target: '2026-12-01' })).toBe(
      'on_track',
    );
    expect(projectHealth({ ...base, predictedFinish: '2026-12-02', target: null })).toBe(
      'on_track',
    );
  });
});

describe('excerpt', () => {
  it('strips markdown and collapses whitespace', () => {
    expect(excerpt('# Title\n\n**bold** _it_ `code` [link](http://x.y) > quote')).toBe(
      'Title bold it code link quote',
    );
  });

  it('keeps the first 160 characters', () => {
    expect(excerpt('a'.repeat(300))).toHaveLength(160);
  });
});

describe('localDate', () => {
  const now = new Date('2026-11-27T22:30:00Z');

  it('reads the date in the zone', () => {
    expect(localDate('UTC', now)).toBe('2026-11-27');
    expect(localDate('Asia/Kolkata', now)).toBe('2026-11-28');
    expect(localDate('America/Los_Angeles', now)).toBe('2026-11-27');
  });

  it('falls back to UTC for an unknown zone', () => {
    expect(localDate('Nope/Zone', now)).toBe('2026-11-27');
  });
});
