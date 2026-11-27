export type Health = 'on_track' | 'at_risk' | 'off_track';

// Days of throughput the prediction reads, and the window the open items are spread over.
export const THROUGHPUT_DAYS = 14;

export function predictFinish(input: {
  open: number;
  done14: number;
  today: string;
}): string | null {
  if (input.done14 === 0) return null;
  const days = input.open === 0 ? 0 : Math.ceil((input.open * THROUGHPUT_DAYS) / input.done14);
  const date = new Date(`${input.today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

// The latest update wins; without one a finish past the target reads as at risk. Never off track
// on its own.
export function projectHealth(input: {
  latestUpdateHealth: Health | null;
  predictedFinish: string | null;
  target: string | null;
}): Health {
  if (input.latestUpdateHealth) return input.latestUpdateHealth;
  const late = input.predictedFinish && input.target && input.predictedFinish > input.target;
  return late ? 'at_risk' : 'on_track';
}

export function excerpt(markdown: string, length = 160): string {
  return markdown
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#*_`>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, length);
}
