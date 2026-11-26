import { t } from 'elysia';
import { isoDate } from '#shared/schemas';

export const milestoneParams = t.Object({ milestoneId: t.Numeric() });

// MilestoneRow from the service. status follows from the progress counts and the
// target date against today; progress is derived issue counts.
export const MilestoneResponse = t.Object({
  id: t.Number(),
  projectId: t.Number(),
  title: t.String(),
  description: t.String(),
  targetDate: t.Nullable(t.String()),
  position: t.Number(),
  status: t.Union([t.Literal('upcoming'), t.Literal('overdue'), t.Literal('completed')]),
  createdAt: t.String(),
  updatedAt: t.String(),
  progress: t.Object({ completed: t.Number(), canceled: t.Number(), total: t.Number() }),
});

export const MilestoneListResponse = t.Array(MilestoneResponse);

export const CrossProjectMilestoneListResponse = t.Array(
  t.Composite([
    MilestoneResponse,
    t.Object({
      projectRef: t.String(),
      projectKey: t.String(),
      projectName: t.String(),
      teamName: t.String(),
    }),
  ]),
);

export const MilestoneOptionListResponse = t.Array(
  t.Object({ id: t.Number(), title: t.String(), targetDate: t.Nullable(t.String()) }),
);

export const createMilestoneBody = t.Object({
  title: t.String({ minLength: 1 }),
  description: t.Optional(t.String()),
  targetDate: t.Optional(t.Nullable(isoDate('Day the milestone is due, or null for none.'))),
});

export const updateMilestoneBody = t.Composite([
  t.Partial(createMilestoneBody),
  t.Object({
    position: t.Optional(t.Number({ description: 'Sort position; lower comes first.' })),
  }),
]);
