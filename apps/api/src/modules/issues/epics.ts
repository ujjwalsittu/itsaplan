import { db, issue, issueType, project, projectColumn } from '@repo/db';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { progressColumns, toProgress, type Progress } from '#shared/progress';

// An epic is an issue whose type is marked isEpic. Its progress counts its direct
// subtasks, by the state type of their columns.
export interface EpicRow {
  id: number;
  sequenceNumber: number;
  identifier: string;
  title: string;
  columnId: number;
  typeId: number | null;
  assigneeUserId: string | null;
  startDate: string | null;
  dueDate: string | null;
  milestoneId: number | null;
  archived: boolean;
  progress: Progress;
}

export async function listEpics(projectId: number): Promise<EpicRow[]> {
  const epic = alias(issue, 'epic');
  const rows = await db
    .select({
      id: epic.id,
      sequenceNumber: epic.sequenceNumber,
      projectKey: project.key,
      title: epic.title,
      columnId: epic.columnId,
      typeId: epic.typeId,
      assigneeUserId: epic.assigneeUserId,
      startDate: epic.startDate,
      dueDate: epic.dueDate,
      milestoneId: epic.milestoneId,
      archivedAt: epic.archivedAt,
      ...progressColumns,
    })
    .from(epic)
    .innerJoin(project, eq(project.id, epic.projectId))
    .innerJoin(issueType, and(eq(issueType.id, epic.typeId), eq(issueType.isEpic, true)))
    .leftJoin(issue, eq(issue.parentId, epic.id))
    .leftJoin(projectColumn, eq(projectColumn.id, issue.columnId))
    .where(and(eq(epic.projectId, projectId), isNull(epic.archivedAt)))
    .groupBy(epic.id, project.key)
    .orderBy(asc(epic.position));
  return rows.map((r) => ({
    id: r.id,
    sequenceNumber: r.sequenceNumber,
    identifier: `${r.projectKey}-${r.sequenceNumber}`,
    title: r.title,
    columnId: r.columnId,
    typeId: r.typeId,
    assigneeUserId: r.assigneeUserId,
    startDate: r.startDate,
    dueDate: r.dueDate,
    milestoneId: r.milestoneId,
    archived: r.archivedAt !== null,
    progress: toProgress(r),
  }));
}
