import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type MilestonePatch,
  type NewMilestoneInput,
  listMilestones,
  listMilestoneOptions,
  searchMilestones,
  getMilestone,
  createMilestone,
  updateMilestone,
  deleteMilestone,
} from '@/lib/api/endpoints/milestones';
import { qk } from '@/services/queryKeys';

// Every milestone write changes the list and can change the milestone a detail page
// is showing.
function invalidateMilestones(qc: ReturnType<typeof useQueryClient>) {
  void qc.invalidateQueries({ queryKey: qk.anyMilestones });
  void qc.invalidateQueries({ queryKey: qk.anyMilestone });
}

export function useMilestonesQuery(projectKey: string | null) {
  return useQuery({
    queryKey: qk.milestones(projectKey ?? ''),
    queryFn: () => listMilestones(projectKey!),
    enabled: projectKey != null,
  });
}

// The milestones an issue can be assigned to. Read under work items, so the picker
// works for a role without access to the milestones pages.
export function useMilestoneOptionsQuery(projectKey: string | null) {
  return useQuery({
    queryKey: qk.milestoneOptions(projectKey ?? ''),
    queryFn: () => listMilestoneOptions(projectKey!),
    enabled: projectKey != null,
  });
}

// The palette's milestone search inside the open project.
export function useMilestoneSearchQuery(
  projectKey: string | null,
  q: string,
  opts: { enabled: boolean },
) {
  const term = q.trim();
  return useQuery({
    queryKey: qk.milestoneSearch(projectKey ?? '', term),
    queryFn: () => searchMilestones(projectKey!, term),
    enabled: opts.enabled && projectKey != null && term.length > 0,
    placeholderData: keepPreviousData,
  });
}

export function useMilestoneQuery(milestoneId: number | null) {
  return useQuery({
    queryKey: qk.milestone(milestoneId ?? -1),
    queryFn: () => getMilestone(milestoneId!),
    enabled: milestoneId != null,
  });
}

export function useCreateMilestone(projectKey: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: NewMilestoneInput) => createMilestone(projectKey, input),
    onSuccess: () => invalidateMilestones(qc),
  });
}

export function useUpdateMilestone() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: number; patch: MilestonePatch }) =>
      updateMilestone(id, patch),
    onSuccess: () => invalidateMilestones(qc),
  });
}

// Deleting a milestone unlinks its issues. Which ones is not known here, so the
// board and the open issues are invalidated by prefix.
export function useDeleteMilestone(projectKey: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => deleteMilestone(id),
    onSuccess: () => {
      invalidateMilestones(qc);
      void qc.invalidateQueries({ queryKey: qk.boardIssues(projectKey) });
      void qc.invalidateQueries({ queryKey: qk.anyIssue });
    },
  });
}
