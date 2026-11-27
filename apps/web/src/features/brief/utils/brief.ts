import type { ProjectHealth } from '@/lib/api/endpoints/supervision';

export type SummarySegment = { text: string } | { identifier: string };

const IDENTIFIER = /\b[A-Z][A-Z0-9]*-\d+\b/g;

// Splits the summary into text and the identifiers that name an item of the brief.
export function linkifyIdentifiers(text: string, itemIds: string[]): SummarySegment[] {
  const known = new Set(itemIds);
  const segments: SummarySegment[] = [];
  let last = 0;
  for (const match of text.matchAll(IDENTIFIER)) {
    if (!known.has(match[0])) continue;
    if (match.index > last) segments.push({ text: text.slice(last, match.index) });
    segments.push({ identifier: match[0] });
    last = match.index + match[0].length;
  }
  if (last < text.length) segments.push({ text: text.slice(last) });
  return segments;
}

export type HealthTone = 'good' | 'warn' | 'bad';

export function healthTone(health: ProjectHealth): HealthTone {
  return health === 'on_track' ? 'good' : health === 'at_risk' ? 'warn' : 'bad';
}

// `today` is a "YYYY-MM-DD" date in the viewer's zone.
export function dueLabel(
  due: string | null,
  today: string,
): { kind: 'overdue' | 'today' | 'upcoming'; date: string } | null {
  if (!due) return null;
  const day = due.slice(0, 10);
  return { kind: day < today ? 'overdue' : day === today ? 'today' : 'upcoming', date: due };
}
