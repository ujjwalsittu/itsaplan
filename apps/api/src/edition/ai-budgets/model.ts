import { t } from 'elysia';

const usd = (description: string) => t.Number({ description: `USD. ${description}` });

const monthlyLimitUsd = t.Number({
  minimum: 0.01,
  maximum: 1_000_000,
  description: 'USD per calendar month (UTC), above 0 and at most 1,000,000.',
});

export const monthQuery = t.Object({
  month: t.Optional(
    t.String({
      pattern: '^[0-9]{4}-(0[1-9]|1[0-2])$',
      description: 'The calendar month, YYYY-MM in UTC. The current month by default.',
    }),
  ),
});

export const budgetParams = t.Object({ budgetId: t.Numeric() });

export const createBudgetBody = t.Object({
  scope: t.UnionEnum(['workspace', 'team', 'agent'], {
    description: 'What the budget covers: the whole workspace, one team or one internal agent.',
  }),
  teamId: t.Optional(t.Number({ description: 'The team of a team budget.' })),
  agentId: t.Optional(t.Number({ description: 'The internal agent of an agent budget.' })),
  monthlyLimitUsd,
});

export const updateBudgetBody = t.Object({ monthlyLimitUsd });

export const BudgetResponse = t.Object({
  id: t.Number(),
  scope: t.UnionEnum(['workspace', 'team', 'agent']),
  teamId: t.Nullable(t.Number()),
  agentId: t.Nullable(t.Number()),
  name: t.String({ description: 'The name of the workspace, the team or the agent.' }),
  monthlyLimitUsd: usd('The limit per month.'),
  spent: usd('What the target spent in the month.'),
  left: usd('The limit less what was spent, at least 0.'),
  usedUp: t.Boolean({ description: 'Whether the spend reached the limit: new work is refused.' }),
  createdAt: t.String(),
  updatedAt: t.String(),
});

export const WorkspaceBudgetsResponse = t.Object({
  month: t.String({ description: 'YYYY-MM.' }),
  spent: usd('What every team of the workspace spent in the month.'),
  limit: t.Nullable(usd("The workspace budget's limit; null without one.")),
  left: t.Nullable(usd('The workspace limit less the spend; null without a workspace budget.')),
  forecast: usd('The spend of the whole month at the rate of the days so far.'),
  dailySpend: t.Array(
    t.Object({ day: t.String({ description: 'YYYY-MM-DD.' }), cost: t.Number() }),
    {
      description: 'Each day of the month up to today.',
    },
  ),
  budgets: t.Array(BudgetResponse),
});

export const TeamBudgetsResponse = t.Object({
  month: t.String({ description: 'YYYY-MM.' }),
  budgets: t.Array(BudgetResponse),
});
