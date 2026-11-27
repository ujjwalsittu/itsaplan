import { db, issue, milestone, project, projectColumn, team } from '@repo/db';
import { and, asc, eq, ilike, inArray, sql, type SQL } from 'drizzle-orm';
import { iso, likePattern, num } from '#shared/lib';
import { computeHealth, type Health } from '#modules/initiatives/health';
import { projectRefSql } from '#modules/teams/ref';
import { progressColumns, toProgress, type Progress } from '#shared/progress';

// Data access for milestones: dated checkpoints inside a project. Issues link to one
// through issue.milestone_id. Status and progress are derived from the linked issues'
// state types and the target date, not stored.

export type MilestoneStatus = 'upcoming' | 'overdue' | 'completed';

export interface MilestoneRow {
  id: number;
  projectId: number;
  title: string;
  description: string;
  targetDate: string | null;
  position: number;
  status: MilestoneStatus;
  health: Health | null;
  createdAt: string;
  updatedAt: string;
  progress: Progress;
}

// Compared in UTC against the date column, like cycle status.
export function milestoneStatus(targetDate: string | null, progress: Progress): MilestoneStatus {
  if (progress.total > 0 && progress.completed + progress.canceled === progress.total)
    return 'completed';
  if (targetDate && targetDate < new Date().toISOString().slice(0, 10)) return 'overdue';
  return 'upcoming';
}

function toMilestone(row: typeof milestone.$inferSelect, progress: Progress): MilestoneRow {
  return {
    id: row.id,
    projectId: row.projectId,
    title: row.title,
    description: row.description,
    targetDate: row.targetDate,
    position: num(row.position),
    status: milestoneStatus(row.targetDate, progress),
    health: computeHealth({
      ...progress,
      startDate: iso(row.createdAt).slice(0, 10),
      targetDate: row.targetDate,
      createdAt: iso(row.createdAt),
    }),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    progress,
  };
}

// Milestones with their issue counts in one query. An archived issue left unfinished
// is off the board, so it is not work the milestone still has; a finished one counts.
function selectMilestones(where: SQL | undefined) {
  return db
    .select({
      row: milestone,
      ...progressColumns,
    })
    .from(milestone)
    .leftJoin(issue, eq(issue.milestoneId, milestone.id))
    .leftJoin(projectColumn, eq(projectColumn.id, issue.columnId))
    .where(where)
    .groupBy(milestone.id);
}

type MilestoneAggregate = Awaited<ReturnType<typeof selectMilestones>>[number];

function mapMilestone(r: MilestoneAggregate): MilestoneRow {
  return toMilestone(r.row, toProgress(r));
}

const order = [
  asc(milestone.position),
  sql`${milestone.targetDate} asc nulls last`,
  asc(milestone.id),
];

const SEARCH_LIMIT = 20;

export async function listMilestones(projectId: number, search?: string): Promise<MilestoneRow[]> {
  const term = search?.trim();
  const query = selectMilestones(
    and(
      eq(milestone.projectId, projectId),
      term ? ilike(milestone.title, likePattern(term)) : undefined,
    ),
  ).orderBy(...order);
  const rows = await (term ? query.limit(SEARCH_LIMIT) : query);
  return rows.map(mapMilestone);
}

export interface CrossProjectMilestoneRow extends MilestoneRow {
  projectRef: string;
  projectKey: string;
  projectName: string;
  teamName: string;
}

export async function listMilestonesInProjects(
  projectIds: number[],
): Promise<CrossProjectMilestoneRow[]> {
  if (projectIds.length === 0) return [];
  const projects = await db
    .select({
      id: project.id,
      ref: projectRefSql,
      key: project.key,
      name: project.name,
      teamName: team.name,
    })
    .from(project)
    .innerJoin(team, eq(team.id, project.teamId))
    .where(and(inArray(project.id, projectIds), eq(project.milestonesEnabled, true)));
  const byId = new Map(projects.map((p) => [p.id, p]));
  const rows = await selectMilestones(inArray(milestone.projectId, [...byId.keys()])).orderBy(
    asc(milestone.projectId),
    ...order,
  );
  return rows.map((r) => {
    const p = byId.get(r.row.projectId)!;
    return {
      ...mapMilestone(r),
      projectRef: p.ref,
      projectKey: p.key,
      projectName: p.name,
      teamName: p.teamName,
    };
  });
}

export async function getMilestone(id: number): Promise<MilestoneRow | null> {
  const [row] = await selectMilestones(eq(milestone.id, id));
  return row ? mapMilestone(row) : null;
}

// Used by the access check on routes that address a milestone by its own id, and by
// the issue checks that a milestone belongs to the issue's project.
export async function getMilestoneProjectId(id: number): Promise<number | null> {
  const [row] = await db
    .select({ projectId: milestone.projectId })
    .from(milestone)
    .where(eq(milestone.id, id));
  return row?.projectId ?? null;
}

// The name an activity entry keeps for a milestone.
export async function getMilestoneRef(
  id: number,
): Promise<{ id: number; projectId: number; title: string } | null> {
  const [row] = await db
    .select({ id: milestone.id, projectId: milestone.projectId, title: milestone.title })
    .from(milestone)
    .where(eq(milestone.id, id));
  return row ?? null;
}

export interface NewMilestoneInput {
  title: string;
  description?: string;
  targetDate?: string | null;
}

export async function createMilestone(
  projectId: number,
  input: NewMilestoneInput,
): Promise<MilestoneRow> {
  const [posRow] = await db
    .select({ pos: sql<number>`COALESCE(MAX(${milestone.position}), 0) + 1000` })
    .from(milestone)
    .where(eq(milestone.projectId, projectId));
  const [row] = await db
    .insert(milestone)
    .values({
      projectId,
      title: input.title,
      description: input.description ?? '',
      targetDate: input.targetDate ?? null,
      position: Number(posRow.pos),
    })
    .returning();
  return toMilestone(row, { completed: 0, canceled: 0, total: 0 });
}

export interface MilestonePatch {
  title?: string;
  description?: string;
  targetDate?: string | null;
  position?: number;
}

// Returns null if the milestone does not exist, which the route maps to a 404.
export async function updateMilestone(
  id: number,
  patch: MilestonePatch,
): Promise<MilestoneRow | null> {
  const set: Partial<typeof milestone.$inferInsert> = {};
  if (patch.title !== undefined) set.title = patch.title;
  if (patch.description !== undefined) set.description = patch.description;
  if (patch.targetDate !== undefined) set.targetDate = patch.targetDate;
  if (patch.position !== undefined) set.position = patch.position;
  if (Object.keys(set).length > 0) {
    set.updatedAt = sql`now()` as unknown as Date;
    await db.update(milestone).set(set).where(eq(milestone.id, id));
  }
  return getMilestone(id);
}

// Linked issues keep existing (issue.milestone_id is set null by the FK).
export async function deleteMilestone(id: number): Promise<void> {
  await db.delete(milestone).where(eq(milestone.id, id));
}
