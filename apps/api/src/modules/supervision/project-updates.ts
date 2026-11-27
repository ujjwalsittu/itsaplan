import { db, issue, milestone, project, projectColumn, projectUpdate, user } from '@repo/db';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { HttpError, iso } from '#shared/lib';
import { assertProjectAdmin, requireUser, type AuthUser } from '#shared/access';
import { getProjectById } from '#modules/projects/service';
import { notifyProjectUpdate } from '#modules/notifications/service';
import { emitWebhookEvents } from '#modules/webhooks/emit';
import type { Health } from '#modules/initiatives/health';
import { projectedFinishes } from '#modules/analytics/service';
import { progressColumns, toProgress } from '#shared/progress';
import { excerpt, projectHealth } from './project-health';

export interface ProjectUpdateResponse {
  id: number;
  projectId: number;
  health: Health;
  body: string;
  author: { id: string; name: string } | null;
  createdAt: string;
}

export interface ProjectHealthRow {
  projectId: number;
  projectKey: string;
  projectName: string;
  health: Health;
  latestUpdate: {
    health: Health;
    excerpt: string;
    createdAt: string;
    author: { id: string; name: string } | null;
  } | null;
  predictedFinish: string | null;
  target: string | null;
}

const updateSelect = {
  id: projectUpdate.id,
  projectId: projectUpdate.projectId,
  health: projectUpdate.health,
  body: projectUpdate.body,
  createdAt: projectUpdate.createdAt,
  authorId: user.id,
  authorName: user.name,
};

type UpdateRow = {
  id: number;
  projectId: number;
  health: string;
  body: string;
  createdAt: Date;
  authorId: string | null;
  authorName: string | null;
};

const toAuthor = (r: UpdateRow) =>
  r.authorId ? { id: r.authorId, name: r.authorName ?? '' } : null;

const toDto = (r: UpdateRow): ProjectUpdateResponse => ({
  id: r.id,
  projectId: r.projectId,
  health: r.health as Health,
  body: r.body,
  author: toAuthor(r),
  createdAt: iso(r.createdAt),
});

export async function listProjectUpdates(projectId: number): Promise<ProjectUpdateResponse[]> {
  const rows = await db
    .select(updateSelect)
    .from(projectUpdate)
    .leftJoin(user, eq(user.id, projectUpdate.authorUserId))
    .where(eq(projectUpdate.projectId, projectId))
    .orderBy(desc(projectUpdate.createdAt), desc(projectUpdate.id))
    .limit(100);
  return rows.map(toDto);
}

export async function createProjectUpdate(
  projectId: number,
  authorUserId: string,
  input: { health: Health; body?: string },
): Promise<ProjectUpdateResponse> {
  const [row] = await db
    .insert(projectUpdate)
    .values({ projectId, authorUserId, health: input.health, body: input.body ?? '' })
    .returning({ id: projectUpdate.id });
  const [created] = await db
    .select(updateSelect)
    .from(projectUpdate)
    .leftJoin(user, eq(user.id, projectUpdate.authorUserId))
    .where(eq(projectUpdate.id, row!.id));
  // The payload carries ids and health only: the body may be private.
  await emitWebhookEvents(
    projectId,
    'project_update.created',
    async () => [{ projectUpdate: { id: row!.id, projectId, health: input.health } }],
    authorUserId,
  );
  // Best-effort: a failed notification must not fail the post.
  try {
    await notifyProjectUpdate({ id: row!.id, projectId, authorUserId });
  } catch (err) {
    console.error('[project-updates] notify failed:', err);
  }
  return toDto(created!);
}

export async function getProjectUpdateProjectId(updateId: number): Promise<number | null> {
  const [row] = await db
    .select({ projectId: projectUpdate.projectId })
    .from(projectUpdate)
    .where(eq(projectUpdate.id, updateId));
  return row?.projectId ?? null;
}

// The author, or an owner of the project or its team, may change or remove an update.
async function loadEditable(
  updateId: number,
  projectId: number,
  actor: AuthUser | null | undefined,
) {
  const current = requireUser(actor);
  const [row] = await db
    .select({ health: projectUpdate.health, authorUserId: projectUpdate.authorUserId })
    .from(projectUpdate)
    .where(and(eq(projectUpdate.id, updateId), eq(projectUpdate.projectId, projectId)));
  if (!row) throw new HttpError(404, 'Project update not found');
  if (row.authorUserId !== current.id) {
    await assertProjectAdmin((await getProjectById(projectId))!, current);
  }
  return row;
}

export async function editProjectUpdate(
  updateId: number,
  projectId: number,
  actor: AuthUser | null | undefined,
  input: { health?: Health; body?: string },
): Promise<ProjectUpdateResponse> {
  const before = await loadEditable(updateId, projectId, actor);
  const [row] = await db
    .update(projectUpdate)
    .set({ health: input.health ?? before.health, ...(input.body != null && { body: input.body }) })
    .where(eq(projectUpdate.id, updateId))
    .returning({ health: projectUpdate.health });
  await emitWebhookEvents(
    projectId,
    'project_update.updated',
    async () => [{ projectUpdate: { id: updateId, projectId, health: row!.health } }],
    requireUser(actor).id,
  );
  const [updated] = await db
    .select(updateSelect)
    .from(projectUpdate)
    .leftJoin(user, eq(user.id, projectUpdate.authorUserId))
    .where(eq(projectUpdate.id, updateId));
  return toDto(updated!);
}

export async function deleteProjectUpdate(
  updateId: number,
  projectId: number,
  actor: AuthUser | null | undefined,
): Promise<void> {
  const before = await loadEditable(updateId, projectId, actor);
  await db.delete(projectUpdate).where(eq(projectUpdate.id, updateId));
  await emitWebhookEvents(
    projectId,
    'project_update.deleted',
    async () => [{ projectUpdate: { id: updateId, projectId, health: before.health } }],
    requireUser(actor).id,
  );
}

// Health, predicted finish and latest update of each project, in a constant number of queries.
export async function projectHealthRows(projectIds: number[]): Promise<ProjectHealthRow[]> {
  if (projectIds.length === 0) return [];
  const projects = await db
    .select({ id: project.id, key: project.key, name: project.name, createdAt: project.createdAt })
    .from(project)
    .where(inArray(project.id, projectIds))
    .orderBy(project.key);

  const progress = new Map(
    (
      await db
        .select({ projectId: issue.projectId, ...progressColumns })
        .from(issue)
        .innerJoin(projectColumn, eq(projectColumn.id, issue.columnId))
        .where(inArray(issue.projectId, projectIds))
        .groupBy(issue.projectId)
    ).map((r) => [r.projectId, toProgress(r)]),
  );

  const predictions = await projectedFinishes(projectIds);

  const targets = new Map(
    (
      await db
        .select({
          projectId: milestone.projectId,
          target: sql<string | null>`max(${milestone.targetDate})`,
        })
        .from(milestone)
        .where(
          and(
            inArray(milestone.projectId, projectIds),
            sql`exists (
              select 1 from ${issue}
              inner join ${projectColumn} on ${projectColumn.id} = ${issue.columnId}
              where ${issue.milestoneId} = ${milestone.id}
                and ${issue.archivedAt} is null
                and ${projectColumn.stateType} not in ('completed', 'canceled')
            )`,
          ),
        )
        .groupBy(milestone.projectId)
    ).map((r) => [r.projectId, r.target]),
  );

  const latest = new Map(
    (
      await db
        .selectDistinctOn([projectUpdate.projectId], updateSelect)
        .from(projectUpdate)
        .leftJoin(user, eq(user.id, projectUpdate.authorUserId))
        .where(inArray(projectUpdate.projectId, projectIds))
        .orderBy(projectUpdate.projectId, desc(projectUpdate.createdAt), desc(projectUpdate.id))
    ).map((r) => [r.projectId, r]),
  );

  return projects.map((p) => {
    const update = latest.get(p.id);
    const predicted = predictions.get(p.id) ?? null;
    const target = targets.get(p.id) ?? null;
    return {
      projectId: p.id,
      projectKey: p.key,
      projectName: p.name,
      health: projectHealth({
        latestUpdateHealth: (update?.health as Health | undefined) ?? null,
        predictedFinish: predicted,
        target,
        progress: progress.get(p.id) ?? { completed: 0, canceled: 0, total: 0 },
        createdAt: iso(p.createdAt),
      }),
      latestUpdate: update
        ? {
            health: update.health as Health,
            excerpt: excerpt(update.body),
            createdAt: iso(update.createdAt),
            author: toAuthor(update),
          }
        : null,
      predictedFinish: predicted,
      target,
    };
  });
}
