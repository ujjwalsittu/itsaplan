import { db, issue, project, projectColumn } from '@repo/db';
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

// The compact issue reference the supervision views share, keyed by issue id.
export async function issueRefs(ids: number[]): Promise<Map<number, SupervisionIssueRef>> {
  if (ids.length === 0) return new Map();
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
    .where(inArray(issue.id, ids));
  return new Map(
    rows.map(({ sequenceNumber, ...r }) => [
      r.id,
      { ...r, identifier: `${r.projectKey}-${sequenceNumber}` },
    ]),
  );
}
