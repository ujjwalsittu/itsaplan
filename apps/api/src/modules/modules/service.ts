import { db, issue, issueModule, project, projectColumn, projectModule, team } from '@repo/db';
import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { HttpError, iso, num, rethrowDuplicate } from '#shared/lib';
import { projectRefSql } from '#modules/teams/ref';
import { assertAssignableMember } from '#modules/members/service';
import { recordActivityForIssues, textSide, type ActivityActor } from '#modules/issues/activity';

// Data access for modules: feature areas of a project that group issues across cycles.
// Issues join one or more through issue_module. Status is stored; progress is derived
// from the member issues' state types.

export type ModuleStatus =
  'backlog' | 'planned' | 'in_progress' | 'paused' | 'completed' | 'canceled';

export interface ModuleProgress {
  completed: number;
  canceled: number;
  total: number;
}

export interface ModuleRow {
  id: number;
  projectId: number;
  name: string;
  description: string;
  status: ModuleStatus;
  leadUserId: string | null;
  startDate: string | null;
  targetDate: string | null;
  position: number;
  createdAt: string;
  updatedAt: string;
  progress: ModuleProgress;
}

function toModule(row: typeof projectModule.$inferSelect, progress: ModuleProgress): ModuleRow {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    description: row.description,
    status: row.status as ModuleStatus,
    leadUserId: row.leadUserId,
    startDate: row.startDate,
    targetDate: row.targetDate,
    position: num(row.position),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    progress,
  };
}

// Modules with their issue counts in one query. An archived issue left unfinished is
// off the board, so it is not work the module still has; a finished one counts.
function selectModules(where: SQL | undefined) {
  return db
    .select({
      row: projectModule,
      total: sql<number>`count(${issue.id}) filter (where ${issue.archivedAt} is null or ${projectColumn.stateType} in ('completed', 'canceled'))`,
      completed: sql<number>`count(*) filter (where ${projectColumn.stateType} = 'completed')`,
      canceled: sql<number>`count(*) filter (where ${projectColumn.stateType} = 'canceled')`,
    })
    .from(projectModule)
    .leftJoin(issueModule, eq(issueModule.moduleId, projectModule.id))
    .leftJoin(issue, eq(issue.id, issueModule.issueId))
    .leftJoin(projectColumn, eq(projectColumn.id, issue.columnId))
    .where(where)
    .groupBy(projectModule.id);
}

type ModuleAggregate = Awaited<ReturnType<typeof selectModules>>[number];

function mapModule(r: ModuleAggregate): ModuleRow {
  return toModule(r.row, {
    total: Number(r.total),
    completed: Number(r.completed),
    canceled: Number(r.canceled),
  });
}

const order = [
  asc(projectModule.position),
  sql`${projectModule.targetDate} asc nulls last`,
  asc(projectModule.id),
];

export async function listModules(projectId: number): Promise<ModuleRow[]> {
  const rows = await selectModules(eq(projectModule.projectId, projectId)).orderBy(...order);
  return rows.map(mapModule);
}

export interface CrossProjectModuleRow extends ModuleRow {
  projectRef: string;
  projectKey: string;
  projectName: string;
  teamName: string;
}

export async function listModulesInProjects(
  projectIds: number[],
): Promise<CrossProjectModuleRow[]> {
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
    .where(inArray(project.id, projectIds));
  const byId = new Map(projects.map((p) => [p.id, p]));
  const rows = await selectModules(inArray(projectModule.projectId, [...byId.keys()])).orderBy(
    asc(projectModule.projectId),
    ...order,
  );
  return rows.map((r) => {
    const p = byId.get(r.row.projectId)!;
    return {
      ...mapModule(r),
      projectRef: p.ref,
      projectKey: p.key,
      projectName: p.name,
      teamName: p.teamName,
    };
  });
}

export async function getModule(id: number): Promise<ModuleRow | null> {
  const [row] = await selectModules(eq(projectModule.id, id));
  return row ? mapModule(row) : null;
}

// Used by the access check on routes that address a module by its own id, and by the
// issue checks that a module belongs to the issue's project.
export async function getModuleProjectId(id: number): Promise<number | null> {
  const [row] = await db
    .select({ projectId: projectModule.projectId })
    .from(projectModule)
    .where(eq(projectModule.id, id));
  return row?.projectId ?? null;
}

// ISO 'YYYY-MM-DD' strings order correctly as plain strings; equal dates are fine.
function assertDateOrder(startDate?: string | null, targetDate?: string | null) {
  if (startDate && targetDate && targetDate < startDate)
    throw new HttpError(400, 'Target date must not precede the start date');
}

export interface NewModuleInput {
  name: string;
  description?: string;
  status?: ModuleStatus;
  leadUserId?: string | null;
  startDate?: string | null;
  targetDate?: string | null;
}

export async function createModule(projectId: number, input: NewModuleInput): Promise<ModuleRow> {
  assertDateOrder(input.startDate, input.targetDate);
  await assertAssignableMember(projectId, input.leadUserId, null, 'Module lead');
  const [posRow] = await db
    .select({ pos: sql<number>`COALESCE(MAX(${projectModule.position}), 0) + 1000` })
    .from(projectModule)
    .where(eq(projectModule.projectId, projectId));
  const [row] = await db
    .insert(projectModule)
    .values({
      projectId,
      name: input.name,
      description: input.description ?? '',
      status: input.status ?? 'planned',
      leadUserId: input.leadUserId ?? null,
      startDate: input.startDate ?? null,
      targetDate: input.targetDate ?? null,
      position: Number(posRow.pos),
    })
    .returning()
    .catch((err) => rethrowDuplicate(err, 'module'));
  return toModule(row, { completed: 0, canceled: 0, total: 0 });
}

export type ModulePatch = Partial<NewModuleInput> & { position?: number };

// Returns null if the module does not exist, which the route maps to a 404.
export async function updateModule(id: number, patch: ModulePatch): Promise<ModuleRow | null> {
  const [before] = await db.select().from(projectModule).where(eq(projectModule.id, id));
  if (!before) return null;
  assertDateOrder(
    patch.startDate === undefined ? before.startDate : patch.startDate,
    patch.targetDate === undefined ? before.targetDate : patch.targetDate,
  );
  await assertAssignableMember(
    before.projectId,
    patch.leadUserId,
    before.leadUserId,
    'Module lead',
  );
  const set: Partial<typeof projectModule.$inferInsert> = {};
  if (patch.name !== undefined) set.name = patch.name;
  if (patch.description !== undefined) set.description = patch.description;
  if (patch.status !== undefined) set.status = patch.status;
  if (patch.leadUserId !== undefined) set.leadUserId = patch.leadUserId;
  if (patch.startDate !== undefined) set.startDate = patch.startDate;
  if (patch.targetDate !== undefined) set.targetDate = patch.targetDate;
  if (patch.position !== undefined) set.position = patch.position;
  if (Object.keys(set).length > 0) {
    set.updatedAt = sql`now()` as unknown as Date;
    await db
      .update(projectModule)
      .set(set)
      .where(eq(projectModule.id, id))
      .catch((err) => rethrowDuplicate(err, 'module'));
  }
  return getModule(id);
}

// Member issues keep existing (their issue_module rows go with the module).
export async function deleteModule(id: number): Promise<void> {
  await db.delete(projectModule).where(eq(projectModule.id, id));
}

// Adds issues of the module's project. An issue already in the module is left as it is.
// Returns how many were added.
export async function addIssuesToModule(
  moduleId: number,
  issueIds: number[],
  actor?: ActivityActor,
): Promise<number> {
  const [mod] = await db.select().from(projectModule).where(eq(projectModule.id, moduleId));
  if (!mod) throw new HttpError(404, 'Module not found');
  const ids = [...new Set(issueIds)];
  const found = await db
    .select({ id: issue.id })
    .from(issue)
    .where(and(eq(issue.projectId, mod.projectId), inArray(issue.id, ids)));
  if (found.length !== ids.length)
    throw new HttpError(400, 'Issues must belong to the same project as the module');
  const added = await db
    .insert(issueModule)
    .values(ids.map((issueId) => ({ issueId, moduleId })))
    .onConflictDoNothing()
    .returning({ issueId: issueModule.issueId });
  const addedIds = added.map((r) => r.issueId);
  if (addedIds.length > 0) {
    await db
      .update(issue)
      .set({ updatedAt: sql`now()` })
      .where(inArray(issue.id, addedIds));
    await recordActivityForIssues(addedIds, { action: 'modules', to: textSide(mod.name) }, actor);
  }
  return addedIds.length;
}

// Removes one issue from the module. Does nothing when it is not a member.
export async function removeIssueFromModule(
  moduleId: number,
  issueId: number,
  actor?: ActivityActor,
): Promise<void> {
  const removed = await db
    .delete(issueModule)
    .where(and(eq(issueModule.moduleId, moduleId), eq(issueModule.issueId, issueId)))
    .returning({ issueId: issueModule.issueId });
  if (removed.length === 0) return;
  const [mod] = await db
    .select({ name: projectModule.name })
    .from(projectModule)
    .where(eq(projectModule.id, moduleId));
  await db
    .update(issue)
    .set({ updatedAt: sql`now()` })
    .where(eq(issue.id, issueId));
  await recordActivityForIssues([issueId], { action: 'modules', from: textSide(mod?.name) }, actor);
}
