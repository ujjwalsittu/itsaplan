import type { AiBudget } from './aiBudgets.service';

export interface BudgetedTargets {
  workspace: boolean;
  teamIds: Set<number>;
  agentIds: Set<number>;
}

// The targets that already have a budget. The API allows one budget per target.
export function budgetedTargets(budgets: AiBudget[]): BudgetedTargets {
  return {
    workspace: budgets.some((budget) => budget.scope === 'workspace'),
    teamIds: new Set(budgets.flatMap((b) => (b.scope === 'team' && b.teamId ? [b.teamId] : []))),
    agentIds: new Set(
      budgets.flatMap((b) => (b.scope === 'agent' && b.agentId ? [b.agentId] : [])),
    ),
  };
}
