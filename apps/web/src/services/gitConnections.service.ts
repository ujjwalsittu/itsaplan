import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  connectGitProvider,
  deleteGitUserMapping,
  disconnectGitProvider,
  listTeamGitProviderConnections,
  setGitUserMapping,
  suggestGitUserMappings,
} from '@/lib/api/endpoints/git';

const teamConnectionsKey = (teamId: number) => ['teamGitConnections', teamId] as const;

export function useTeamGitProviderConnectionsQuery(teamId: number) {
  return useQuery({
    queryKey: teamConnectionsKey(teamId),
    queryFn: () => listTeamGitProviderConnections(teamId),
  });
}

export function useConnectGitProvider(teamId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Parameters<typeof connectGitProvider>[1]) =>
      connectGitProvider(teamId, input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: teamConnectionsKey(teamId) });
      qc.invalidateQueries({ queryKey: ['gitConnections'] });
    },
  });
}

export function useDisconnectGitProvider(teamId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (connectionId: number) => disconnectGitProvider(teamId, connectionId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: teamConnectionsKey(teamId) });
      qc.invalidateQueries({ queryKey: ['gitConnections'] });
    },
  });
}

const userMappingsKey = (teamId: number, connectionId: number) =>
  ['gitUserMappings', teamId, connectionId] as const;

export function useGitUserMappingSuggestionsQuery(
  teamId: number,
  connectionId: number,
  enabled: boolean,
) {
  return useQuery({
    queryKey: userMappingsKey(teamId, connectionId),
    queryFn: () => suggestGitUserMappings(teamId, connectionId),
    enabled,
  });
}

export function useSetGitUserMapping(teamId: number, connectionId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { providerLogin: string; userId: string | null }) => {
      if (input.userId)
        await setGitUserMapping(teamId, connectionId, {
          providerLogin: input.providerLogin,
          userId: input.userId,
        });
      else await deleteGitUserMapping(teamId, connectionId, input.providerLogin);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: userMappingsKey(teamId, connectionId) }),
  });
}
