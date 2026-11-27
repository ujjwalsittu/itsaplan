import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { qk } from '@/services/queryKeys';
import { revScope } from '@/utils/revScopes';

// Refetches the Brief when this project's board scope moves. A scope is one project, so
// the page mounts one of these for each project the Brief lists.
export default function BriefLiveRefresh({ projectId }: { projectId: number }) {
  useLiveRefresh({ scope: revScope.board(projectId), targets: [qk.brief, qk.briefSummary] });
  return null;
}
