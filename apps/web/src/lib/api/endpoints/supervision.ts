import { request } from '@/lib/api/core/client';

export type ProjectHealth = 'on_track' | 'at_risk' | 'off_track';
export type DecisionStatus = 'open' | 'answered' | 'withdrawn';

export interface Waiting {
  id: number;
  issueId: number;
  waitingOnUserId: string | null;
  waitingOnName: string | null;
  waitingOnText: string;
  note: string;
  since: string;
}

export interface WaitingInput {
  waitingOnUserId?: string | null;
  waitingOnText?: string;
  note?: string;
}

export interface SupervisionIssueRef {
  id: number;
  identifier: string;
  title: string;
  projectId: number;
  projectKey: string;
  stateType: string;
  columnName: string;
  priority: string | null;
  dueDate: string | null;
  milestoneId: number | null;
}

export interface Decision {
  id: number;
  projectId: number;
  issue: SupervisionIssueRef;
  askedUserId: string;
  askedByUserId: string | null;
  question: string;
  options: string[];
  status: DecisionStatus;
  answer: string;
  answeredByUserId: string | null;
  answeredAt: string | null;
  createdAt: string;
}

export interface AskDecisionInput {
  askedUserId: string;
  question: string;
  options?: string[];
}

export interface BlockedReason {
  kind: 'blocked_by' | 'waiting_on' | 'stale';
  detail: string;
  since: string;
  hidden?: boolean;
}

export interface BlockedRow {
  issue: SupervisionIssueRef;
  reasons: BlockedReason[];
}

export interface Author {
  id: string;
  name: string;
}

export interface ProjectUpdate {
  id: number;
  projectId: number;
  health: ProjectHealth;
  body: string;
  author: Author | null;
  createdAt: string;
}

export interface ProjectUpdateInput {
  health: ProjectHealth;
  body?: string;
}

export interface ProjectHealthRow {
  projectId: number;
  projectKey: string;
  projectName: string;
  health: ProjectHealth;
  latestUpdate: {
    health: ProjectHealth;
    excerpt: string;
    createdAt: string;
    author: Author | null;
  } | null;
  predictedFinish: string | null;
  target: string | null;
}

export interface Brief {
  since: string;
  generatedAt: string;
  needsMe: {
    issue: SupervisionIssueRef;
    why: 'decision' | 'mentioned' | 'assigned';
    decisionId: number | null;
    due: string | null;
    overdue: boolean;
  }[];
  blocked: BlockedRow[];
  done: {
    projectId: number;
    projectKey: string;
    items: {
      issue: SupervisionIssueRef;
      completedAt: string;
      by: { id: string; name: string; isAgent: boolean } | null;
    }[];
  }[];
  milestonesDue: {
    id: number;
    title: string;
    projectId: number;
    projectKey: string;
    targetDate: string;
    open: number;
    total: number;
    assignedToMeOpen: number;
  }[];
  projects: ProjectHealthRow[];
}

export interface BriefSummary {
  text: string | null;
  itemIds: string[];
  teamName: string | null;
}

export const getWaiting = (issueId: number) =>
  request<Waiting | null>(`/issues/${issueId}/waiting`);

export const setWaiting = (issueId: number, input: WaitingInput) =>
  request<Waiting>(`/issues/${issueId}/waiting`, { method: 'PUT', body: JSON.stringify(input) });

export const clearWaiting = (issueId: number) =>
  request<void>(`/issues/${issueId}/waiting`, { method: 'DELETE' });

export const listIssueDecisions = (issueId: number, status?: DecisionStatus) =>
  request<Decision[]>(`/issues/${issueId}/decisions${status ? `?status=${status}` : ''}`);

export const listMyDecisions = (status?: DecisionStatus) =>
  request<Decision[]>(`/decisions${status ? `?status=${status}` : ''}`);

export const askDecision = (issueId: number, input: AskDecisionInput) =>
  request<Decision>(`/issues/${issueId}/decisions`, {
    method: 'POST',
    body: JSON.stringify(input),
  });

export const answerDecision = (id: number, answer: string) =>
  request<Decision>(`/decisions/${id}/answer`, {
    method: 'POST',
    body: JSON.stringify({ answer }),
  });

export const withdrawDecision = (id: number) =>
  request<Decision>(`/decisions/${id}/withdraw`, { method: 'POST' });

export const listBlocked = () => request<BlockedRow[]>('/blocked');

export const listProjectUpdates = (projectKey: string) =>
  request<ProjectUpdate[]>(`/projects/${encodeURIComponent(projectKey)}/updates`);

export const createProjectUpdate = (projectKey: string, input: ProjectUpdateInput) =>
  request<ProjectUpdate>(`/projects/${encodeURIComponent(projectKey)}/updates`, {
    method: 'POST',
    body: JSON.stringify(input),
  });

export const updateProjectUpdate = (id: number, input: Partial<ProjectUpdateInput>) =>
  request<ProjectUpdate>(`/project-updates/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });

export const deleteProjectUpdate = (id: number) =>
  request<void>(`/project-updates/${id}`, { method: 'DELETE' });

export const getProjectHealth = (projectKey: string) =>
  request<ProjectHealthRow>(`/projects/${encodeURIComponent(projectKey)}/health`);

export const getBrief = () => request<Brief>('/brief');

export const getBriefSummary = () => request<BriefSummary>('/brief/summary');

export const markBriefSeen = () =>
  request<{ lastSeenAt: string }>('/brief/seen', { method: 'POST' });
