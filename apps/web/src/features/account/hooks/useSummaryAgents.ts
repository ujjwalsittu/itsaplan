import { useQueries } from '@tanstack/react-query';
import { listProjectAgents, type ProjectAgent } from '@/lib/api/endpoints/agents';
import { useProjectsQuery } from '@/services/projects.service';
import { qk } from '@/services/queryKeys';

// The internal agents of the projects the user can open, each once. The API makes the
// final call on which of them the user may chat with.
export function useSummaryAgents(): ProjectAgent[] {
  const projects = (useProjectsQuery().data ?? []).filter((project) => !project.isHidden);
  const lists = useQueries({
    queries: projects.map((project) => ({
      queryKey: qk.agentDirectory(project.teamId, project.id),
      queryFn: () => listProjectAgents(project.ref),
    })),
  });
  const byId = new Map<number, ProjectAgent>();
  for (const agent of lists.flatMap((list) => list.data ?? [])) {
    if (agent.kind === 'internal') byId.set(agent.id, agent);
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}
