import { t } from 'elysia';

export const dashboardParams = t.Object({ workspaceId: t.Numeric() });

export const dashboardQuery = t.Object({
  days: t.Optional(
    t.Numeric({ minimum: 1, maximum: 365, description: 'The window, in days back from now.' }),
  ),
});

const Health = t.Union([t.Literal('on_track'), t.Literal('at_risk'), t.Literal('off_track')]);

const day = t.String({ description: 'YYYY-MM-DD, UTC' });

export const WorkspaceDashboardResponse = t.Object({
  from: t.String(),
  to: t.String(),
  summary: t.Object({
    teams: t.Number(),
    projects: t.Number({ description: 'Projects that are not archived.' }),
    people: t.Number({
      description: 'Distinct members of its teams and projects, agents excluded.',
    }),
    agents: t.Number(),
    openIssues: t.Number(),
    storageBytes: t.Nullable(
      t.Number({ description: 'Attachments of the workspace; null over MCP.' }),
    ),
  }),
  agents: t.Object({
    runsPerDay: t.Array(t.Object({ day, runs: t.Number() })),
    top: t.Array(t.Object({ agentId: t.Number(), name: t.String(), runs: t.Number() })),
  }),
  schedules: t.Array(
    t.Object({
      scheduleId: t.Number(),
      name: t.String(),
      agentId: t.Number(),
      agentName: t.String(),
      projectId: t.Number(),
      projectKey: t.String(),
      projectName: t.String(),
      nextRunAt: t.String(),
    }),
  ),
  time: t.Object({
    minutesPerDay: t.Array(t.Object({ day, minutes: t.Number() })),
    top: t.Array(t.Object({ userId: t.String(), name: t.String(), minutes: t.Number() })),
  }),
  flow: t.Object({
    created: t.Number(),
    completed: t.Number(),
    openByState: t.Array(t.Object({ stateType: t.String(), count: t.Number() })),
  }),
  projects: t.Array(
    t.Object({
      projectId: t.Number(),
      key: t.String(),
      name: t.String(),
      teamId: t.Number(),
      activity: t.Number(),
      openIssues: t.Number(),
      health: Health,
    }),
  ),
  teams: t.Array(
    t.Object({
      teamId: t.Number(),
      name: t.String(),
      activity: t.Number(),
      projects: t.Number(),
      members: t.Number(),
      openIssues: t.Number(),
    }),
  ),
});
