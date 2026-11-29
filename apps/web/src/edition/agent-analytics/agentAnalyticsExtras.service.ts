import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { request } from '@/lib/api/core/client';
import type { AgentAnalyticsScope } from '@/lib/api/endpoints/agentAnalytics';

// `cost` is USD, null where no model call of the group could be priced.
export interface AgentAnalyticsExtras {
  from: string;
  to: string;
  byPerson: {
    userId: string;
    name: string;
    runs: number;
    inputTokens: number;
    outputTokens: number;
    cost: number | null;
  }[];
  byTrigger: { trigger: string; runs: number; cost: number | null }[];
  bySchedule: {
    scheduleId: number;
    name: string;
    runs: number;
    failures: number;
    cost: number | null;
  }[];
  tools: { tool: string; calls: number; failures: number }[];
  runTime: { day: string; medianMs: number; p95Ms: number }[];
}

export function getAgentAnalyticsExtras(scope: AgentAnalyticsScope, days: number) {
  const q = new URLSearchParams({ days: String(days) });
  if ('workspaceId' in scope) {
    return request<AgentAnalyticsExtras>(
      `/workspaces/${scope.workspaceId}/agent-analytics/extras?${q}`,
    );
  }
  if (scope.projectIds.length > 0) q.set('projectIds', scope.projectIds.join(','));
  return request<AgentAnalyticsExtras>(`/teams/${scope.teamId}/agent-analytics/extras?${q}`);
}

export function useAgentAnalyticsExtrasQuery(scope: AgentAnalyticsScope, days: number) {
  return useQuery({
    queryKey: ['agentAnalyticsExtras', scope, days],
    queryFn: () => getAgentAnalyticsExtras(scope, days),
    placeholderData: keepPreviousData,
  });
}
