import { db, issue, project, projectColumn, userPreference } from '@repo/db';
import { inArray, eq } from 'drizzle-orm';

export interface SupervisionIssueRef {
  id: number;
  identifier: string;
  title: string;
  projectId: number;
  projectKey: string;
  stateType: string;
  columnName: string;
  priority: string | null;
  dueDate: string | null;
  milestoneId: number | null;
}

// Postgres takes at most 65535 parameters in one query.
const REF_CHUNK = 10_000;

// The compact issue reference the supervision views share, keyed by issue id.
export async function issueRefs(ids: number[]): Promise<Map<number, SupervisionIssueRef>> {
  const refs = new Map<number, SupervisionIssueRef>();
  for (let i = 0; i < ids.length; i += REF_CHUNK) {
    const rows = await db
      .select({
        id: issue.id,
        sequenceNumber: issue.sequenceNumber,
        title: issue.title,
        projectId: issue.projectId,
        projectKey: project.key,
        stateType: projectColumn.stateType,
        columnName: projectColumn.name,
        priority: issue.priority,
        dueDate: issue.dueDate,
        milestoneId: issue.milestoneId,
      })
      .from(issue)
      .innerJoin(project, eq(project.id, issue.projectId))
      .innerJoin(projectColumn, eq(projectColumn.id, issue.columnId))
      .where(inArray(issue.id, ids.slice(i, i + REF_CHUNK)));
    for (const { sequenceNumber, ...r } of rows)
      refs.set(r.id, { ...r, identifier: `${r.projectKey}-${sequenceNumber}` });
  }
  return refs;
}

// The calendar date ('YYYY-MM-DD') it is in an IANA zone at `now`; an unknown zone reads as UTC.
export function localDate(timezone: string, now: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export async function userLocalDate(userId: string, now: Date = new Date()): Promise<string> {
  const [row] = await db
    .select({ timezone: userPreference.timezone })
    .from(userPreference)
    .where(eq(userPreference.userId, userId));
  return localDate(row?.timezone ?? 'UTC', now);
}
