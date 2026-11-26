'use client';

import { useTranslations } from 'next-intl';
import { useShell } from '@/context/shellContext';
import { Skeleton } from '@/components/ui/skeleton';
import { useMilestoneQuery } from '@/services/milestones.service';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { titlePath, useDocumentTitle } from '@/hooks/useDocumentTitle';
import { qk } from '@/services/queryKeys';
import { revScope } from '@/utils/revScopes';
import MilestoneHeader from './components/MilestoneHeader';
import MilestoneIssuesBoard from './components/MilestoneIssuesBoard';

// One milestone: its header over the board of the issues that count toward it.
export default function MilestoneDetailPage({ milestoneId }: { milestoneId: number }) {
  const t = useTranslations('milestones');
  const { project } = useShell();
  const projectKey = project?.project.ref ?? null;
  const query = useMilestoneQuery(milestoneId);
  const milestone = query.data;
  useDocumentTitle(titlePath(project?.project.name, !query.isError && milestone?.title));

  // A milestone write bumps the board scope, so its own progress refreshes with it.
  useLiveRefresh({
    scope: project ? revScope.board(project.project.id) : null,
    targets: [qk.milestone(milestoneId), qk.boardIssues(projectKey ?? '')],
  });

  if (!project || !projectKey) return null;
  if (!milestone)
    return query.isLoading ? (
      <Skeleton className="m-6 h-8 w-64" />
    ) : (
      <p className="px-6 py-8 text-sm text-muted-foreground">{t('notFound')}</p>
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <MilestoneHeader milestone={milestone} projectKey={projectKey} />
      <MilestoneIssuesBoard milestone={milestone} />
    </div>
  );
}
