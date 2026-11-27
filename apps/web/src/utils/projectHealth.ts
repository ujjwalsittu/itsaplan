import type { ProjectHealth } from '@/lib/api/endpoints/supervision';

export type HealthTone = 'good' | 'warn' | 'bad';

export function healthTone(health: ProjectHealth): HealthTone {
  return health === 'on_track' ? 'good' : health === 'at_risk' ? 'warn' : 'bad';
}

// Both values are dates or timestamps; only the date part is compared.
export function finishVsTarget(
  predictedFinish: string | null,
  target: string | null,
): 'early' | 'late' | null {
  if (!predictedFinish || !target) return null;
  const finish = predictedFinish.slice(0, 10);
  const day = target.slice(0, 10);
  return finish > day ? 'late' : finish < day ? 'early' : null;
}
