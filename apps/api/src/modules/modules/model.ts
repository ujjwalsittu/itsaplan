import { t } from 'elysia';
import { isoDate } from '#shared/schemas';

export const moduleParams = t.Object({ moduleId: t.Numeric() });
export const moduleIssueParams = t.Object({ moduleId: t.Numeric(), issueId: t.Numeric() });

const ModuleStatus = t.Union([
  t.Literal('backlog'),
  t.Literal('planned'),
  t.Literal('in_progress'),
  t.Literal('paused'),
  t.Literal('completed'),
  t.Literal('canceled'),
]);

// ModuleRow from the service. status is stored; progress is derived issue counts.
export const ModuleResponse = t.Object({
  id: t.Number(),
  projectId: t.Number(),
  name: t.String(),
  description: t.String(),
  status: ModuleStatus,
  leadUserId: t.Nullable(t.String()),
  startDate: t.Nullable(t.String()),
  targetDate: t.Nullable(t.String()),
  position: t.Number(),
  createdAt: t.String(),
  updatedAt: t.String(),
  progress: t.Object({ completed: t.Number(), canceled: t.Number(), total: t.Number() }),
});

export const listModulesQuery = t.Object({
  search: t.Optional(
    t.String({
      description: 'Case-insensitive substring of the name. Returns at most 20 matches.',
    }),
  ),
});

export const ModuleListResponse = t.Array(ModuleResponse);

export const CrossProjectModuleListResponse = t.Array(
  t.Composite([
    ModuleResponse,
    t.Object({
      projectRef: t.String(),
      projectKey: t.String(),
      projectName: t.String(),
      teamName: t.String(),
    }),
  ]),
);

export const ModuleOptionListResponse = t.Array(
  t.Object({ id: t.Number(), name: t.String(), status: ModuleStatus }),
);

export const createModuleBody = t.Object({
  name: t.String({ minLength: 1 }),
  description: t.Optional(t.String()),
  status: t.Optional(ModuleStatus),
  leadUserId: t.Optional(t.Nullable(t.String({ description: 'Project member user id.' }))),
  startDate: t.Optional(t.Nullable(isoDate('Day the module starts, or null for none.'))),
  targetDate: t.Optional(t.Nullable(isoDate('Day the module is due, or null for none.'))),
});

export const updateModuleBody = t.Composite([
  t.Partial(createModuleBody),
  t.Object({
    position: t.Optional(t.Number({ description: 'Sort position; lower comes first.' })),
  }),
]);

export const addModuleIssuesBody = t.Object({
  issueIds: t.Array(t.Integer(), { minItems: 1, description: 'Issue ids of this project.' }),
});

export const AddModuleIssuesResponse = t.Object({ added: t.Number() });
