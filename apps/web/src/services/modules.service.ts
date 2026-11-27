import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type ModulePatch,
  type NewModuleInput,
  listModules,
  listModuleOptions,
  searchModules,
  getModule,
  createModule,
  updateModule,
  deleteModule,
  addIssuesToModule,
  removeIssueFromModule,
} from '@/lib/api/endpoints/modules';
import { qk } from '@/services/queryKeys';

// Every module write changes the list and can change the module a detail page is
// showing.
function invalidateModules(qc: ReturnType<typeof useQueryClient>) {
  void qc.invalidateQueries({ queryKey: qk.anyModules });
  void qc.invalidateQueries({ queryKey: qk.anyModule });
}

export function useModulesQuery(projectKey: string | null) {
  return useQuery({
    queryKey: qk.modules(projectKey ?? ''),
    queryFn: () => listModules(projectKey!),
    enabled: projectKey != null,
  });
}

// The modules an issue can belong to. Read under work items, so the picker works for
// a role without access to the module pages.
export function useModuleOptionsQuery(projectKey: string | null) {
  return useQuery({
    queryKey: qk.moduleOptions(projectKey ?? ''),
    queryFn: () => listModuleOptions(projectKey!),
    enabled: projectKey != null,
  });
}

// The palette's module search inside the open project.
export function useModuleSearchQuery(
  projectKey: string | null,
  q: string,
  opts: { enabled: boolean },
) {
  const term = q.trim();
  return useQuery({
    queryKey: qk.moduleSearch(projectKey ?? '', term),
    queryFn: () => searchModules(projectKey!, term),
    enabled: opts.enabled && projectKey != null && term.length > 0,
    placeholderData: keepPreviousData,
  });
}

export function useModuleQuery(moduleId: number | null) {
  return useQuery({
    queryKey: qk.module(moduleId ?? -1),
    queryFn: () => getModule(moduleId!),
    enabled: moduleId != null,
  });
}

export function useCreateModule(projectKey: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: NewModuleInput) => createModule(projectKey, input),
    onSuccess: () => invalidateModules(qc),
  });
}

export function useUpdateModule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: number; patch: ModulePatch }) => updateModule(id, patch),
    onSuccess: () => invalidateModules(qc),
  });
}

// Which issues a module touches is not known to the list or the open issues, so the
// board and the open issues are invalidated by prefix.
function invalidateMembers(qc: ReturnType<typeof useQueryClient>, projectKey: string) {
  invalidateModules(qc);
  void qc.invalidateQueries({ queryKey: qk.boardIssues(projectKey) });
  void qc.invalidateQueries({ queryKey: qk.anyIssue });
}

// Deleting a module takes its issues out of it.
export function useDeleteModule(projectKey: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => deleteModule(id),
    onSuccess: () => invalidateMembers(qc, projectKey),
  });
}

export function useAddModuleIssues(projectKey: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, issueIds }: { id: number; issueIds: number[] }) =>
      addIssuesToModule(id, issueIds),
    onSuccess: () => invalidateMembers(qc, projectKey),
  });
}

export function useRemoveModuleIssue(projectKey: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, issueId }: { id: number; issueId: number }) =>
      removeIssueFromModule(id, issueId),
    onSuccess: () => invalidateMembers(qc, projectKey),
  });
}
