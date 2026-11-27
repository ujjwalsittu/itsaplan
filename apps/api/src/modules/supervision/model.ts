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

export const decisionIdParams = t.Object({ decisionId: t.Numeric() });

const DecisionStatus = t.Union([t.Literal('open'), t.Literal('answered'), t.Literal('withdrawn')]);

export const decisionListQuery = t.Object({ status: t.Optional(DecisionStatus) });

export const askDecisionBody = t.Object({
  askedUserId: t.String({ description: 'A human member of the issue project.' }),
  question: t.String({ minLength: 1, maxLength: 2000 }),
  options: t.Optional(
    t.Array(t.String({ minLength: 1, maxLength: 255 }), {
      maxItems: 10,
      description: 'Suggested answers. Without them the answer is free text.',
    }),
  ),
});

export const answerDecisionBody = t.Object({ answer: t.String({ minLength: 1, maxLength: 5000 }) });

export const DecisionResponse = t.Object({
  id: t.Number(),
  projectId: t.Number(),
  issue: SupervisionIssueRef,
  askedUserId: t.String(),
  askedByUserId: t.Nullable(t.String()),
  question: t.String(),
  options: t.Array(t.String()),
  status: DecisionStatus,
  answer: t.String(),
  answeredByUserId: t.Nullable(t.String()),
  answeredAt: t.Nullable(t.String()),
  createdAt: t.String(),
});

const Health = t.Union([t.Literal('on_track'), t.Literal('at_risk'), t.Literal('off_track')]);
const Author = t.Nullable(t.Object({ id: t.String(), name: t.String() }));

export const createProjectUpdateBody = t.Object({
  health: Health,
  body: t.Optional(t.String({ maxLength: 20000, description: 'Markdown.' })),
});

export const updateProjectUpdateBody = t.Partial(createProjectUpdateBody);

export const projectUpdateIdParams = t.Object({ updateId: t.Numeric() });

export const ProjectUpdateResponse = t.Object({
  id: t.Number(),
  projectId: t.Number(),
  health: Health,
  body: t.String(),
  author: Author,
  createdAt: t.String(),
});

export const ProjectHealthRowResponse = t.Object({
  projectId: t.Number(),
  projectKey: t.String(),
  projectName: t.String(),
  health: Health,
  latestUpdate: t.Nullable(
    t.Object({
      health: Health,
      excerpt: t.String(),
      createdAt: t.String(),
      author: Author,
    }),
  ),
  predictedFinish: t.Nullable(t.String()),
  target: t.Nullable(t.String()),
});

const Why = t.Union([t.Literal('decision'), t.Literal('mentioned'), t.Literal('assigned')]);

export const BriefResponse = t.Object({
  since: t.String(),
  generatedAt: t.String(),
  needsMe: t.Array(
    t.Object({
      issue: SupervisionIssueRef,
      why: Why,
      decisionId: t.Nullable(t.Number()),
      due: t.Nullable(t.String()),
      overdue: t.Boolean(),
    }),
  ),
  blocked: t.Array(BlockedRowResponse),
  done: t.Array(
    t.Object({
      projectId: t.Number(),
      projectKey: t.String(),
      items: t.Array(
        t.Object({
          issue: SupervisionIssueRef,
          completedAt: t.String(),
          by: t.Nullable(t.Object({ id: t.String(), name: t.String(), isAgent: t.Boolean() })),
        }),
      ),
    }),
  ),
  milestonesDue: t.Array(
    t.Object({
      id: t.Number(),
      title: t.String(),
      projectId: t.Number(),
      projectKey: t.String(),
      targetDate: t.String(),
      open: t.Number(),
      total: t.Number(),
      assignedToMeOpen: t.Number(),
    }),
  ),
  projects: t.Array(ProjectHealthRowResponse),
});

export const BriefSeenResponse = t.Object({ lastSeenAt: t.String() });

export const BriefSummaryResponse = t.Object({
  text: t.Nullable(t.String()),
  itemIds: t.Array(t.String()),
  teamName: t.Nullable(
    t.String({ description: 'The team of the summary agent: only its projects are summarized.' }),
  ),
});

// Slack signs the raw form body, so it is read as text and parsed after the check.
export const SlackInteractivityBody = t.String();

export const SlackInteractivityResponse = t.Object({ ok: t.Boolean() });
