'use client';

import type { AgentAnalyticsScope } from '@/lib/api/endpoints/agentAnalytics';
import { Skeleton } from '@/components/ui/skeleton';
import AgentAnalyticsExtrasView from './agent-analytics/AgentAnalyticsExtrasView';
import { useAgentAnalyticsExtrasQuery } from './agent-analytics/agentAnalyticsExtras.service';

// The panels below an agent dashboard, over the scope and the window it shows.
export default function AgentAnalyticsExtras({
  scope,
  days,
}: {
  scope: AgentAnalyticsScope;
  days: number;
}) {
  const { data } = useAgentAnalyticsExtrasQuery(scope, days);
  return data ? <AgentAnalyticsExtrasView data={data} /> : <Skeleton className="h-64 w-full" />;
}
