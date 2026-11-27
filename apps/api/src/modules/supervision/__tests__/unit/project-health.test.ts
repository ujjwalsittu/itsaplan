import { describe, expect, it } from 'bun:test';
import { excerpt, projectHealth } from '../../project-health';
import { localDate } from '../../service';

describe('projectHealth', () => {
  const now = new Date('2026-11-15T00:00:00Z');
  const base = {
    latestUpdateHealth: null,
    predictedFinish: null,
    target: null,
    progress: { completed: 0, canceled: 0, total: 0 },
    createdAt: '2026-11-01T09:30:00.000Z',
    now,
  };

  it('uses the latest update when there is one', () => {
    expect(
      projectHealth({
        ...base,
        latestUpdateHealth: 'off_track',
        predictedFinish: '2026-01-01',
        target: '2026-12-01',
      }),
    ).toBe('off_track');
  });

  it('is on_track without a target', () => {
    expect(projectHealth({ ...base, predictedFinish: '2027-01-01' })).toBe('on_track');
  });

  it('measures progress against the time from the project start to the target', () => {
    const withProgress = (completed: number) =>
      projectHealth({
        ...base,
        target: '2026-11-29',
        progress: { completed, canceled: 0, total: 10 },
      });
    // Half of the time (14 of 28 days) is gone.
    expect(withProgress(5)).toBe('on_track');
    expect(withProgress(3)).toBe('at_risk');
    expect(withProgress(1)).toBe('off_track');
  });

  it('is off_track once the target is reached with work left', () => {
    expect(
      projectHealth({
        ...base,
        target: '2026-11-10',
        progress: { completed: 9, canceled: 0, total: 10 },
      }),
    ).toBe('off_track');
  });

  it('is at_risk when the progress is on track but the predicted finish is after the target', () => {
    const input = {
      ...base,
      target: '2026-11-29',
      progress: { completed: 5, canceled: 0, total: 10 },
    };
    expect(projectHealth({ ...input, predictedFinish: '2026-12-10' })).toBe('at_risk');
    expect(projectHealth({ ...input, predictedFinish: '2026-11-29' })).toBe('on_track');
  });

  it('keeps off_track when the predicted finish is also late', () => {
    expect(
      projectHealth({
        ...base,
        target: '2026-11-29',
        predictedFinish: '2026-12-10',
        progress: { completed: 1, canceled: 0, total: 10 },
      }),
    ).toBe('off_track');
  });

  it('falls back to the predicted finish when there is no work to measure', () => {
    const input = { ...base, target: '2026-12-01' };
    expect(projectHealth({ ...input, predictedFinish: '2026-12-02' })).toBe('at_risk');
    expect(projectHealth({ ...input, predictedFinish: '2026-12-01' })).toBe('on_track');
    expect(projectHealth({ ...input, predictedFinish: null })).toBe('on_track');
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
