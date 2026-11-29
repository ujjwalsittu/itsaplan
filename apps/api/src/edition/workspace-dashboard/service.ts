import {
  agentSchedule,
  aiAgent,
  db,
  issue,
  issueActivity,
  issueStatus,
  issueWorklog,
  project,
  projectColumn,
  projectMember,
  team,
  teamMember,
  user,
  workspaceStoredBytes,
} from '@repo/db';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  ne,
  notInArray,
  sql,
} from 'drizzle-orm';
import { iso } from '#shared/lib';
import { tracedRuns } from '#modules/agents/core/runtime/analytics';
import { spansTableExists } from '#modules/agents/core/runtime/store';
import { projectHealthRows } from '#modules/supervision/project-updates';
import type { WorkspaceDashboardResponse } from './model';

type Dashboard = (typeof WorkspaceDashboardResponse)['static'];

const DAY_MS = 24 * 60 * 60 * 1000;
const CLOSED = ['completed', 'canceled'];

// The UTC days from `from` to `to`, both included, so a chart has a point for every day.
function daysBetween(from: Date, to: Date): string[] {
  const days: string[] = [];
  for (
    let at = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate());
    at <= to.getTime();
    at += DAY_MS
  ) {
    days.push(new Date(at).toISOString().slice(0, 10));
  }
  return days;
}

function topBy<T>(rows: T[], value: (row: T) => number, limit: number): T[] {
  return rows
    .filter((row) => value(row) > 0)
    .sort((a, b) => value(b) - value(a))
    .slice(0, limit);
}

// A count per key, summed from rows that may hold a key more than once.
function sumBy<T>(rows: T[], key: (row: T) => number, value: (row: T) => number) {
  const sums = new Map<number, number>();
  for (const row of rows) sums.set(key(row), (sums.get(key(row)) ?? 0) + value(row));
  return sums;
}

// The teams and the projects that are not archived. `reachable`, the projects an MCP call or a
// bound agent may read, narrows both: a team counts only through a project it may read.
async function dashboardScope(workspaceId: number, reachable: number[] | undefined) {
  const [teams, projects] = await Promise.all([
    db
      .select({ id: team.id, name: team.name })
      .from(team)
      .where(eq(team.workspaceId, workspaceId))
      .orderBy(team.name),
    db
      .select({ id: project.id, key: project.key, name: project.name, teamId: project.teamId })
      .from(project)
      .innerJoin(team, eq(team.id, project.teamId))
      .where(and(eq(team.workspaceId, workspaceId), isNull(project.archivedAt))),
  ]);
  if (!reachable) return { teams, projects };
  const open = projects.filter((p) => reachable.includes(p.id));
  const teamIds = new Set(open.map((p) => p.teamId));
  return { teams: teams.filter((t) => teamIds.has(t.id)), projects: open };
}

// Every figure is read in a constant number of queries, whatever the workspace holds.
export async function getWorkspaceDashboard(
  workspaceId: number,
  days: number,
  reachable: number[] | undefined,
): Promise<Dashboard> {
  const to = new Date();
  const from = new Date(to.getTime() - days * DAY_MS);
  // A worklog is dated by day only, so the time figures start at the whole first day, the
  // first bar of the chart.
  const fromDay = from.toISOString().slice(0, 10);
  const { teams, projects } = await dashboardScope(workspaceId, reachable);
  const teamIds = teams.map((t) => t.id);
  const projectIds = projects.map((p) => p.id);
  const anyTeam = teamIds.length > 0;
  const anyProject = projectIds.length > 0;
  const none = Promise.resolve([]);

  const [
    agents,
    people,
    open,
    created,
    completed,
    activity,
    members,
    schedules,
    minutesPerDay,
    topMinutes,
    runs,
    storageBytes,
  ] = await Promise.all([
    anyTeam
      ? db
          .select({ id: aiAgent.id, name: user.name })
          .from(aiAgent)
          .innerJoin(user, eq(user.id, aiAgent.userId))
          .where(inArray(aiAgent.teamId, teamIds))
      : none,
    anyTeam ? countPeople(teamIds, projectIds) : 0,
    anyProject
      ? db
          .select({
            projectId: issue.projectId,
            stateType: projectColumn.stateType,
            count: sql<number>`count(*)::int`,
          })
          .from(issue)
          .innerJoin(projectColumn, eq(projectColumn.id, issue.columnId))
          .where(
            and(
              inArray(issue.projectId, projectIds),
              isNull(issue.archivedAt),
              notInArray(projectColumn.stateType, CLOSED),
            ),
          )
          .groupBy(issue.projectId, projectColumn.stateType)
      : none,
    anyProject
      ? db
          .select({ count: sql<number>`count(*)::int` })
          .from(issue)
          .where(and(inArray(issue.projectId, projectIds), gte(issue.createdAt, from)))
      : none,
    anyProject
      ? db
          .select({ count: sql<number>`count(DISTINCT ${issueStatus.issueId})::int` })
          .from(issueStatus)
          .innerJoin(issue, eq(issue.id, issueStatus.issueId))
          .where(
            and(
              inArray(issue.projectId, projectIds),
              eq(issueStatus.stateType, 'completed'),
              isNull(issueStatus.leftAt),
              gte(issueStatus.enteredAt, from),
            ),
          )
      : none,
    anyProject
      ? db
          .select({ projectId: issue.projectId, count: sql<number>`count(*)::int` })
          .from(issueActivity)
          .innerJoin(issue, eq(issue.id, issueActivity.issueId))
          .where(and(inArray(issue.projectId, projectIds), gte(issueActivity.createdAt, from)))
          .groupBy(issue.projectId)
      : none,
    anyTeam
      ? db
          .select({ teamId: teamMember.teamId, count: sql<number>`count(*)::int` })
          .from(teamMember)
          .where(and(inArray(teamMember.teamId, teamIds), ne(teamMember.role, 'agent')))
          .groupBy(teamMember.teamId)
      : none,
    anyProject
      ? db
          .select({
            scheduleId: agentSchedule.id,
            name: agentSchedule.name,
            agentId: agentSchedule.agentId,
            agentName: user.name,
            projectId: project.id,
            projectKey: project.key,
            projectName: project.name,
            nextRunAt: agentSchedule.nextRunAt,
          })
          .from(agentSchedule)
          .innerJoin(aiAgent, eq(aiAgent.id, agentSchedule.agentId))
          .innerJoin(user, eq(user.id, aiAgent.userId))
          .innerJoin(project, eq(project.id, agentSchedule.projectId))
          .where(
            and(
              inArray(agentSchedule.projectId, projectIds),
              eq(agentSchedule.status, 'active'),
              isNotNull(agentSchedule.nextRunAt),
            ),
          )
          .orderBy(asc(agentSchedule.nextRunAt), asc(agentSchedule.id))
          .limit(5)
      : none,
    anyProject
      ? db
          .select({
            day: issueWorklog.spentOn,
            minutes: sql<number>`sum(${issueWorklog.minutes})::int`,
          })
          .from(issueWorklog)
          .innerJoin(issue, eq(issue.id, issueWorklog.issueId))
          .where(and(inArray(issue.projectId, projectIds), gte(issueWorklog.spentOn, fromDay)))
          .groupBy(issueWorklog.spentOn)
      : none,
    anyProject
      ? db
          .select({
            userId: issueWorklog.userId,
            name: user.name,
            minutes: sql<number>`sum(${issueWorklog.minutes})::int`,
          })
          .from(issueWorklog)
          .innerJoin(issue, eq(issue.id, issueWorklog.issueId))
          .innerJoin(user, eq(user.id, issueWorklog.userId))
          .where(and(inArray(issue.projectId, projectIds), gte(issueWorklog.spentOn, fromDay)))
          .groupBy(issueWorklog.userId, user.name)
          .orderBy(desc(sql`sum(${issueWorklog.minutes})`), asc(user.name))
          .limit(3)
      : none,
    anyProject ? runsPerDayAndAgent(teamIds, projectIds, from) : none,
    reachable ? null : workspaceStoredBytes(workspaceId),
  ]);

  const dayList = daysBetween(from, to);
  const openByProject = sumBy(
    open,
    (r) => r.projectId,
    (r) => r.count,
  );
  const activityByProject = new Map(activity.map((r) => [r.projectId, r.count]));
  const membersByTeam = new Map(members.map((r) => [r.teamId, r.count]));

  const runsByDay = new Map<string, number>();
  const runsByAgent = new Map<number, number>();
  for (const row of runs) {
    runsByDay.set(row.day, (runsByDay.get(row.day) ?? 0) + row.runs);
    if (row.agent_id != null) {
      runsByAgent.set(row.agent_id, (runsByAgent.get(row.agent_id) ?? 0) + row.runs);
    }
  }
  const minutesByDay = new Map(minutesPerDay.map((r) => [r.day, r.minutes]));

  const openByState = new Map<string, number>();
  for (const row of open) {
    openByState.set(row.stateType, (openByState.get(row.stateType) ?? 0) + row.count);
  }

  const activeProjects = topBy(projects, (p) => activityByProject.get(p.id) ?? 0, 5);
  const health = new Map(
    (await projectHealthRows(activeProjects.map((p) => p.id))).map((r) => [r.projectId, r.health]),
  );
  const projectsByTeam = sumBy(
    projects,
    (p) => p.teamId,
    () => 1,
  );
  const activityByTeam = sumBy(
    projects,
    (p) => p.teamId,
    (p) => activityByProject.get(p.id) ?? 0,
  );
  const openByTeam = sumBy(
    projects,
    (p) => p.teamId,
    (p) => openByProject.get(p.id) ?? 0,
  );

  return {
    from: iso(from),
    to: iso(to),
    summary: {
      teams: teams.length,
      projects: projects.length,
      people,
      agents: agents.length,
      openIssues: open.reduce((total, r) => total + r.count, 0),
      storageBytes,
    },
    agents: {
      runsPerDay: dayList.map((day) => ({ day, runs: runsByDay.get(day) ?? 0 })),
      top: agents
        .map((a) => ({ agentId: a.id, name: a.name, runs: runsByAgent.get(a.id) ?? 0 }))
        .filter((a) => a.runs > 0)
        .sort((a, b) => b.runs - a.runs || a.name.localeCompare(b.name))
        .slice(0, 3),
    },
    schedules: schedules.map((s) => ({ ...s, nextRunAt: iso(s.nextRunAt!) })),
    time: {
      minutesPerDay: dayList.map((day) => ({ day, minutes: minutesByDay.get(day) ?? 0 })),
      top: topMinutes,
    },
    flow: {
      created: created[0]?.count ?? 0,
      completed: completed[0]?.count ?? 0,
      openByState: ['backlog', 'unstarted', 'started'].map((stateType) => ({
        stateType,
        count: openByState.get(stateType) ?? 0,
      })),
    },
    projects: activeProjects.map((p) => ({
      projectId: p.id,
      key: p.key,
      name: p.name,
      teamId: p.teamId,
      activity: activityByProject.get(p.id) ?? 0,
      openIssues: openByProject.get(p.id) ?? 0,
      health: health.get(p.id) ?? 'on_track',
    })),
    teams: topBy(teams, (t) => activityByTeam.get(t.id) ?? 0, 5).map((t) => ({
      teamId: t.id,
      name: t.name,
      activity: activityByTeam.get(t.id) ?? 0,
      projects: projectsByTeam.get(t.id) ?? 0,
      members: membersByTeam.get(t.id) ?? 0,
      openIssues: openByTeam.get(t.id) ?? 0,
    })),
  };
}

// The people in its teams or projects. An agent's bot user is a member too, so it is left out.
async function countPeople(teamIds: number[], projectIds: number[]): Promise<number> {
  const inProjects = projectIds.length
    ? sql`UNION SELECT ${projectMember.userId} FROM ${projectMember}
           WHERE ${inArray(projectMember.projectId, projectIds)}`
    : sql``;
  const rows = await db.execute<{ count: number }>(sql`
    SELECT count(*)::int AS count FROM (
      SELECT ${teamMember.userId} AS user_id FROM ${teamMember}
       WHERE ${inArray(teamMember.teamId, teamIds)} AND ${teamMember.role} <> 'agent'
      ${inProjects}
    ) people
    WHERE NOT EXISTS (SELECT 1 FROM ${aiAgent} WHERE ${aiAgent.userId} = people.user_id)
  `);
  return Number(rows[0]?.count ?? 0);
}

type RunRow = { day: string; agent_id: number | null; runs: number };

async function runsPerDayAndAgent(
  teamIds: number[],
  projectIds: number[],
  from: Date,
): Promise<RunRow[]> {
  if (!(await spansTableExists())) return [];
  const rows = await db.execute(sql`
    WITH runs AS (${tracedRuns({ teamIds, projectIds }, from)})
    SELECT to_char(started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
           agent_id,
           count(*)::int AS runs
      FROM runs
     GROUP BY 1, 2
  `);
  return rows as unknown as RunRow[];
}
