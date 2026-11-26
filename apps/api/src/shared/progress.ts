import { issue, projectColumn } from '@repo/db';
import { sql } from 'drizzle-orm';

// The issue counts milestones and modules report, selected over a left join of
// issue and projectColumn. An archived issue left unfinished is off the board, so it is
// not work that is still open; a finished one counts.
export const progressColumns = {
  total: sql<number>`count(${issue.id}) filter (where ${issue.archivedAt} is null or ${projectColumn.stateType} in ('completed', 'canceled'))`,
  completed: sql<number>`count(*) filter (where ${projectColumn.stateType} = 'completed')`,
  canceled: sql<number>`count(*) filter (where ${projectColumn.stateType} = 'canceled')`,
};

export interface Progress {
  completed: number;
  canceled: number;
  total: number;
}

export function toProgress(r: { total: number; completed: number; canceled: number }): Progress {
  return { total: Number(r.total), completed: Number(r.completed), canceled: Number(r.canceled) };
}
