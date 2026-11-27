import { computeHealth, type Health } from '#modules/initiatives/health';
import type { Progress } from '#shared/progress';

// The latest update wins. Without one, a project with a milestone target is judged like an
// initiative: its progress against the time from its creation to that target. A finish predicted
// past the target downgrades an on-track result to at risk. Without a target it is on track.
export function projectHealth(input: {
  latestUpdateHealth: Health | null;
  predictedFinish: string | null;
  target: string | null;
  progress: Progress;
  createdAt: string;
  now?: Date;
}): Health {
  if (input.latestUpdateHealth) return input.latestUpdateHealth;
  if (!input.target) return 'on_track';
  const measured = computeHealth({
    ...input.progress,
    startDate: input.createdAt.slice(0, 10),
    targetDate: input.target,
    createdAt: input.createdAt,
    now: input.now,
  });
  if (measured && measured !== 'on_track') return measured;
  return input.predictedFinish && input.predictedFinish > input.target ? 'at_risk' : 'on_track';
}

export function excerpt(markdown: string, length = 160): string {
  return markdown
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#*_`>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, length);
}
