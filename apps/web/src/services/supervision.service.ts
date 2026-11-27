import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type AskDecisionInput,
  type ProjectUpdateInput,
  type WaitingInput,
  answerDecision,
  askDecision,
  clearWaiting,
  createProjectUpdate,
  deleteProjectUpdate,
  updateProjectUpdate,
  getBrief,
  getBriefSummary,
  getProjectHealth,
  listBlocked,
  listIssueDecisions,
  listMyDecisions,
  listProjectUpdates,
  markBriefSeen,
  setWaiting,
  withdrawDecision,
} from '@/lib/api/endpoints/supervision';
import { qk } from '@/services/queryKeys';

// Waiting and decisions show on the issue, and a decision also changes the briefs
// and the inbox of the people involved.
function useRefreshIssue() {
  const qc = useQueryClient();
  return (issueId: number) => {
    void qc.invalidateQueries({ queryKey: qk.issue(issueId) });
    void qc.invalidateQueries({ queryKey: qk.feed(issueId) });
    void qc.invalidateQueries({ queryKey: qk.blocked });
  };
}

export function useSetWaiting(issueId: number) {
  const refresh = useRefreshIssue();
  return useMutation({
    mutationFn: (input: WaitingInput) => setWaiting(issueId, input),
    onSuccess: () => refresh(issueId),
  });
}

export function useClearWaiting(issueId: number) {
  const refresh = useRefreshIssue();
  return useMutation({
    mutationFn: () => clearWaiting(issueId),
    onSuccess: () => refresh(issueId),
  });
}

export function useIssueDecisionsQuery(issueId: number) {
  return useQuery({
    queryKey: qk.issueDecisions(issueId),
    queryFn: () => listIssueDecisions(issueId),
  });
}

export function useAskDecision(issueId: number) {
  const qc = useQueryClient();
  const refresh = useRefreshIssue();
  return useMutation({
    mutationFn: (input: AskDecisionInput) => askDecision(issueId, input),
    onSuccess: () => {
      refresh(issueId);
      void qc.invalidateQueries({ queryKey: qk.myDecisions });
    },
  });
}

export function useAnswerDecision(issueId: number) {
  const qc = useQueryClient();
  const refresh = useRefreshIssue();
  return useMutation({
    mutationFn: ({ id, answer }: { id: number; answer: string }) => answerDecision(id, answer),
    onSuccess: () => {
      refresh(issueId);
      void qc.invalidateQueries({ queryKey: qk.myDecisions });
      void qc.invalidateQueries({ queryKey: qk.brief });
    },
  });
}

export function useWithdrawDecision(issueId: number) {
  const qc = useQueryClient();
  const refresh = useRefreshIssue();
  return useMutation({
    mutationFn: (id: number) => withdrawDecision(id),
    onSuccess: () => {
      refresh(issueId);
      void qc.invalidateQueries({ queryKey: qk.myDecisions });
      void qc.invalidateQueries({ queryKey: qk.brief });
    },
  });
}

export function useMyDecisionsQuery() {
  return useQuery({ queryKey: qk.myDecisions, queryFn: () => listMyDecisions() });
}

export function useBlockedQuery() {
  return useQuery({ queryKey: qk.blocked, queryFn: listBlocked });
}

// The Brief spans every project the user reads. BriefPage refetches it when a project's board
// scope moves; decisions and mentions have no scope, so it also refetches on window focus and
// every five minutes.
export function useBriefQuery() {
  return useQuery({
    queryKey: qk.brief,
    queryFn: getBrief,
    refetchOnWindowFocus: true,
    refetchInterval: 5 * 60_000,
  });
}

export function useBriefSummaryQuery() {
  return useQuery({ queryKey: qk.briefSummary, queryFn: getBriefSummary, staleTime: 5 * 60_000 });
}

export function useMarkBriefSeen() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: markBriefSeen,
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.brief }),
  });
}

export function useProjectUpdatesQuery(projectKey: string | null) {
  return useQuery({
    queryKey: qk.projectUpdates(projectKey ?? ''),
    queryFn: () => listProjectUpdates(projectKey!),
    enabled: projectKey != null,
  });
}

export function useProjectHealthQuery(projectKey: string | null) {
  return useQuery({
    queryKey: qk.projectHealth(projectKey ?? ''),
    queryFn: () => getProjectHealth(projectKey!),
    enabled: projectKey != null,
  });
}

function useRefreshProjectUpdates(projectKey: string) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: qk.projectUpdates(projectKey) });
    void qc.invalidateQueries({ queryKey: qk.projectHealth(projectKey) });
    void qc.invalidateQueries({ queryKey: qk.brief });
  };
}

export function useCreateProjectUpdate(projectKey: string) {
  return useMutation({
    mutationFn: (input: ProjectUpdateInput) => createProjectUpdate(projectKey, input),
    onSuccess: useRefreshProjectUpdates(projectKey),
  });
}

export function useEditProjectUpdate(projectKey: string) {
  return useMutation({
    mutationFn: ({ id, ...input }: Partial<ProjectUpdateInput> & { id: number }) =>
      updateProjectUpdate(id, input),
    onSuccess: useRefreshProjectUpdates(projectKey),
  });
}

export function useDeleteProjectUpdate(projectKey: string) {
  return useMutation({
    mutationFn: deleteProjectUpdate,
    onSuccess: useRefreshProjectUpdates(projectKey),
  });
}
