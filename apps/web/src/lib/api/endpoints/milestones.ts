import { request } from '@/lib/api/core/client';
import type { InitiativeHealth } from '@/lib/api/endpoints/initiatives';

// A dated checkpoint of a project. status follows from the progress counts and the
// target date against today; progress follows from the linked issues' states; health
// compares the progress with the time since creation.
export type MilestoneStatus = 'upcoming' | 'overdue' | 'completed';

export interface MilestoneProgress {
  completed: number;
  canceled: number;
  total: number;
}

export interface Milestone {
  id: number;
  projectId: number;
  title: string;
  description: string;
  targetDate: string | null;
  position: number;
  status: MilestoneStatus;
  health: InitiativeHealth | null;
  createdAt: string;
  updatedAt: string;
  progress: MilestoneProgress;
}

// A milestone as a picker option, for assigning an issue to one.
export interface MilestoneOption {
  id: number;
  title: string;
  targetDate: string | null;
}

export interface NewMilestoneInput {
  title: string;
  description?: string;
  targetDate?: string | null;
}

export interface MilestonePatch {
  title?: string;
  description?: string;
  targetDate?: string | null;
  position?: number;
}

// Milestones — the list takes projectKey, ops on one milestone take its own id.
export const listMilestones = (projectKey: string) =>
  request<Milestone[]>(`/projects/${projectKey}/milestones`);

// Title search inside one project, at most 20 matches.
export const searchMilestones = (projectKey: string, search: string) =>
  request<Milestone[]>(`/projects/${projectKey}/milestones?${new URLSearchParams({ search })}`);

export const listMilestoneOptions = (projectKey: string) =>
  request<MilestoneOption[]>(`/projects/${projectKey}/milestones/options`);

export const getMilestone = (id: number) => request<Milestone>(`/milestones/${id}`);

export const createMilestone = (projectKey: string, input: NewMilestoneInput) =>
  request<Milestone>(`/projects/${projectKey}/milestones`, {
    method: 'POST',
    body: JSON.stringify(input),
  });

export const updateMilestone = (id: number, patch: MilestonePatch) =>
  request<Milestone>(`/milestones/${id}`, { method: 'PATCH', body: JSON.stringify(patch) });

export const deleteMilestone = (id: number) =>
  request<void>(`/milestones/${id}`, { method: 'DELETE' });
