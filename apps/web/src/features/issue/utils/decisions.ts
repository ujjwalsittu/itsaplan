import type { Decision } from '@/lib/api/endpoints/supervision';

export const DECISION_MAX_OPTIONS = 10;

// Options are answered with a button, no options with a text box.
export function decisionAnswerMode(options: string[]): 'options' | 'text' {
  return options.length > 0 ? 'options' : 'text';
}

export function canAnswerDecision(decision: Decision, userId: string | null): boolean {
  return decision.status === 'open' && userId != null && decision.askedUserId === userId;
}

export function canWithdrawDecision(decision: Decision, userId: string | null): boolean {
  return (
    decision.status === 'open' &&
    userId != null &&
    (decision.askedUserId === userId || decision.askedByUserId === userId)
  );
}

// Open decisions first, each group newest first.
export function sortDecisions(decisions: Decision[]): Decision[] {
  const rank = (d: Decision) => (d.status === 'open' ? 0 : 1);
  return [...decisions].sort((a, b) => rank(a) - rank(b) || b.createdAt.localeCompare(a.createdAt));
}

// The option rows of the ask form, without blank rows.
export function cleanOptions(rows: string[]): string[] {
  return rows.map((row) => row.trim()).filter(Boolean);
}
