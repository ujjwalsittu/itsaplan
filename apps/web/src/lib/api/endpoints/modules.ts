import { request } from '@/lib/api/core/client';

// A feature area of a project. status is stored; progress follows from the member
// issues' states.
export type ModuleStatus =
  'backlog' | 'planned' | 'in_progress' | 'paused' | 'completed' | 'canceled';

export interface ModuleProgress {
  completed: number;
  canceled: number;
  total: number;
}

export interface Module {
  id: number;
  projectId: number;
  name: string;
  description: string;
  status: ModuleStatus;
  leadUserId: string | null;
  startDate: string | null;
  targetDate: string | null;
  position: number;
  createdAt: string;
  updatedAt: string;
  progress: ModuleProgress;
}

// A module as a picker option, for placing an issue in it.
export interface ModuleOption {
  id: number;
  name: string;
  status: ModuleStatus;
}

export interface NewModuleInput {
  name: string;
  description?: string;
  status?: ModuleStatus;
  leadUserId?: string | null;
  startDate?: string | null;
  targetDate?: string | null;
}

export interface ModulePatch extends Partial<NewModuleInput> {
  position?: number;
}

// Modules: the list takes projectKey, ops on one module take its own id.
export const listModules = (projectKey: string) =>
  request<Module[]>(`/projects/${projectKey}/modules`);

// Name search inside one project, at most 20 matches.
export const searchModules = (projectKey: string, search: string) =>
  request<Module[]>(`/projects/${projectKey}/modules?${new URLSearchParams({ search })}`);

export const listModuleOptions = (projectKey: string) =>
  request<ModuleOption[]>(`/projects/${projectKey}/modules/options`);

export const getModule = (id: number) => request<Module>(`/modules/${id}`);

export const createModule = (projectKey: string, input: NewModuleInput) =>
  request<Module>(`/projects/${projectKey}/modules`, {
    method: 'POST',
    body: JSON.stringify(input),
  });

export const updateModule = (id: number, patch: ModulePatch) =>
  request<Module>(`/modules/${id}`, { method: 'PATCH', body: JSON.stringify(patch) });

export const deleteModule = (id: number) => request<void>(`/modules/${id}`, { method: 'DELETE' });

export const addIssuesToModule = (id: number, issueIds: number[]) =>
  request<{ added: number }>(`/modules/${id}/issues`, {
    method: 'POST',
    body: JSON.stringify({ issueIds }),
  });

export const removeIssueFromModule = (id: number, issueId: number) =>
  request<void>(`/modules/${id}/issues/${issueId}`, { method: 'DELETE' });
