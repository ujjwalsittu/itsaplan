import { useQuery } from '@tanstack/react-query';
import { listEpics } from '@/lib/api/endpoints/issues';
import { qk } from '@/services/queryKeys';

export function useEpicsQuery(projectKey: string | null) {
  return useQuery({
    queryKey: qk.epics(projectKey ?? ''),
    queryFn: () => listEpics(projectKey!),
    enabled: projectKey != null,
  });
}
