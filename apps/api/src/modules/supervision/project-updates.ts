import {
  db,
  issue,
  issueStatus,
  milestone,
  project,
  projectColumn,
  projectUpdate,
  user,
} from '@repo/db';
import { and, desc, eq, gte, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import { iso } from '#shared/lib';
import { emitWebhookEvents } from '#modules/webhooks/emit';
import {
  THROUGHPUT_DAYS,
  excerpt,
  predictFinish,
  projectHealth,
  type Health,
} from './project-health';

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
  return toDto(created!);
}

const openColumn = notInArray(projectColumn.stateType, ['completed', 'canceled']);

// Health, predicted finish and latest update of each project, in a constant number of queries.
// `today` is the caller's local date.
export async function projectHealthRows(
  projectIds: number[],
  { today }: { today: string },
): Promise<ProjectHealthRow[]> {
  if (projectIds.length === 0) return [];
  const projects = await db
    .select({ id: project.id, key: project.key, name: project.name })
    .from(project)
    .where(inArray(project.id, projectIds))
    .orderBy(project.key);

  const open = new Map(
    (
      await db
        .select({ projectId: issue.projectId, n: sql<number>`count(*)::int` })
        .from(issue)
        .innerJoin(projectColumn, eq(projectColumn.id, issue.columnId))
        .where(and(inArray(issue.projectId, projectIds), isNull(issue.archivedAt), openColumn))
        .groupBy(issue.projectId)
    ).map((r) => [r.projectId, r.n]),
  );

  const since = sql`now() - make_interval(days => ${THROUGHPUT_DAYS})`;
  const done14 = new Map(
    (
      await db
        .select({
          projectId: issue.projectId,
          n: sql<number>`count(distinct ${issue.id})::int`,
        })
        .from(issueStatus)
        .innerJoin(issue, eq(issue.id, issueStatus.issueId))
        .innerJoin(projectColumn, eq(projectColumn.id, issue.columnId))
        .where(
          and(
            inArray(issue.projectId, projectIds),
            isNull(issue.archivedAt),
            eq(projectColumn.stateType, 'completed'),
            eq(issueStatus.stateType, 'completed'),
            gte(issueStatus.enteredAt, since),
          ),
        )
        .groupBy(issue.projectId)
    ).map((r) => [r.projectId, r.n]),
  );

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
    const predicted = predictFinish({
      open: open.get(p.id) ?? 0,
      done14: done14.get(p.id) ?? 0,
      today,
    });
    const target = targets.get(p.id) ?? null;
    return {
      projectId: p.id,
      projectKey: p.key,
      projectName: p.name,
      health: projectHealth({
        latestUpdateHealth: (update?.health as Health | undefined) ?? null,
        predictedFinish: predicted,
        target,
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
