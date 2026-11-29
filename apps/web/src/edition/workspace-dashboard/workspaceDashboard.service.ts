import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { request } from '@/lib/api/core/client';
import type { ProjectHealth } from '@/lib/api/endpoints/supervision';

// Days are 'YYYY-MM-DD' in UTC, one entry for every day of the window.
export interface WorkspaceDashboard {
  from: string;
  to: string;
  summary: {
    teams: number;
    projects: number;
    people: number;
    agents: number;
    openIssues: number;
    storageBytes: number | null;
  };
  agents: {
    runsPerDay: { day: string; runs: number }[];
    top: { agentId: number; name: string; runs: number }[];
  };
  schedules: {
    scheduleId: number;
    name: string;
    agentId: number;
    agentName: string;
    projectId: number;
    projectKey: string;
    projectName: string;
    nextRunAt: string;
  }[];
  time: {
    minutesPerDay: { day: string; minutes: number }[];
    top: { userId: string; name: string; minutes: number }[];
  };
  flow: {
    created: number;
    completed: number;
    openByState: { stateType: 'backlog' | 'unstarted' | 'started'; count: number }[];
  };
  projects: {
    projectId: number;
    key: string;
    name: string;
    teamId: number;
    activity: number;
    openIssues: number;
    health: ProjectHealth;
  }[];
  teams: {
    teamId: number;
    name: string;
    activity: number;
    projects: number;
    members: number;
    openIssues: number;
  }[];
}

export const getWorkspaceDashboard = (workspaceId: number, days: number) =>
  request<WorkspaceDashboard>(`/workspaces/${workspaceId}/dashboard?days=${days}`);

export function useWorkspaceDashboardQuery(workspaceId: number, days: number) {
  return useQuery({
    queryKey: ['workspace', workspaceId, 'dashboard', days],
    queryFn: () => getWorkspaceDashboard(workspaceId, days),
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: true,
  });
}
