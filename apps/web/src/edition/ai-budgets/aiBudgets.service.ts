import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { request } from '@/lib/api/core/client';

export type AiBudgetScope = 'workspace' | 'team' | 'agent';

// Amounts are USD. `name` is the workspace's, the team's or the agent's.
export interface AiBudget {
  id: number;
  scope: AiBudgetScope;
  teamId: number | null;
  agentId: number | null;
  name: string;
  monthlyLimitUsd: number;
  spent: number;
  left: number;
  usedUp: boolean;
  createdAt: string;
  updatedAt: string;
}

// `limit` and `left` are null without a workspace budget. Days are 'YYYY-MM-DD' in UTC,
// each day of the month up to today.
export interface WorkspaceAiBudgets {
  month: string;
  spent: number;
  limit: number | null;
  left: number | null;
  forecast: number;
  dailySpend: { day: string; cost: number }[];
  budgets: AiBudget[];
}

export interface AiBudgetInput {
  scope: AiBudgetScope;
  teamId?: number;
  agentId?: number;
  monthlyLimitUsd: number;
}

export const getWorkspaceAiBudgets = (workspaceId: number, month: string) =>
  request<WorkspaceAiBudgets>(`/workspaces/${workspaceId}/ai-budgets?month=${month}`);

export const createAiBudget = (workspaceId: number, input: AiBudgetInput) =>
  request<AiBudget>(`/workspaces/${workspaceId}/ai-budgets`, {
    method: 'POST',
    body: JSON.stringify(input),
  });

export const updateAiBudget = (budgetId: number, monthlyLimitUsd: number) =>
  request<AiBudget>(`/ai-budgets/${budgetId}`, {
    method: 'PATCH',
    body: JSON.stringify({ monthlyLimitUsd }),
  });

export const deleteAiBudget = (budgetId: number) =>
  request<void>(`/ai-budgets/${budgetId}`, { method: 'DELETE' });

const budgetsKey = (workspaceId: number) => ['workspace', workspaceId, 'aiBudgets'] as const;

export function useWorkspaceAiBudgetsQuery(workspaceId: number, month: string) {
  return useQuery({
    queryKey: [...budgetsKey(workspaceId), month],
    queryFn: () => getWorkspaceAiBudgets(workspaceId, month),
    placeholderData: keepPreviousData,
  });
}

function useRefreshBudgets(workspaceId: number) {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: budgetsKey(workspaceId) });
}

export function useCreateAiBudget(workspaceId: number) {
  const refresh = useRefreshBudgets(workspaceId);
  return useMutation({
    mutationFn: (input: AiBudgetInput) => createAiBudget(workspaceId, input),
    onSuccess: refresh,
  });
}

export function useUpdateAiBudget(workspaceId: number) {
  const refresh = useRefreshBudgets(workspaceId);
  return useMutation({
    mutationFn: ({ budgetId, monthlyLimitUsd }: { budgetId: number; monthlyLimitUsd: number }) =>
      updateAiBudget(budgetId, monthlyLimitUsd),
    onSuccess: refresh,
  });
}

export function useDeleteAiBudget(workspaceId: number) {
  const refresh = useRefreshBudgets(workspaceId);
  return useMutation({
    mutationFn: (budgetId: number) => deleteAiBudget(budgetId),
    onSuccess: refresh,
  });
}
