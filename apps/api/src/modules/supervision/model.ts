import { t } from 'elysia';

export const issueIdParams = t.Object({ issueId: t.Numeric() });

export const WaitingResponse = t.Object({
  id: t.Number(),
  issueId: t.Number(),
  waitingOnUserId: t.Nullable(t.String()),
  waitingOnName: t.Nullable(t.String()),
  waitingOnText: t.String(),
  note: t.String(),
  since: t.String(),
});

export const setWaitingBody = t.Object({
  waitingOnUserId: t.Optional(
    t.Nullable(t.String({ description: 'A human member of the issue project, or null for none.' })),
  ),
  waitingOnText: t.Optional(
    t.String({ maxLength: 255, description: 'Who or what the issue waits on, when not a member.' }),
  ),
  note: t.Optional(t.String({ maxLength: 2000 })),
});

export const SupervisionIssueRef = t.Object({
  id: t.Number(),
  identifier: t.String(),
  title: t.String(),
  projectId: t.Number(),
  projectKey: t.String(),
  stateType: t.String(),
  columnName: t.String(),
  priority: t.Nullable(t.String()),
  dueDate: t.Nullable(t.String()),
  milestoneId: t.Nullable(t.Number()),
});

export const BlockedRowResponse = t.Object({
  issue: SupervisionIssueRef,
  reasons: t.Array(
    t.Object({
      kind: t.Union([t.Literal('blocked_by'), t.Literal('waiting_on'), t.Literal('stale')]),
      detail: t.String(),
      since: t.String(),
      hidden: t.Optional(t.Boolean()),
    }),
  ),
});
