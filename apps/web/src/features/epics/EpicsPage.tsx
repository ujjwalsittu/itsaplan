'use client';

import { useTranslations } from 'next-intl';
import { useShell } from '@/context/shellContext';
import { titlePath, useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { useProjectFeatures } from '@/hooks/useProjectFeatures';
import { EmptyState } from '@/components/common/page/EmptyState';
import ListSkeleton from '@/components/common/skeleton/ListSkeleton';
import { useEpicsQuery } from '@/services/epics.service';
import { useMilestoneOptionsQuery } from '@/services/milestones.service';
import { qk } from '@/services/queryKeys';
import { hasEpicType } from '@/utils/project';
import { revScope } from '@/utils/revScopes';
import EpicRow from './components/EpicRow';

// A project's epics with their state, assignee, dates, milestone and the progress of
// their subtasks.
export default function EpicsPage() {
  const t = useTranslations('epics');
  const { project } = useShell();

  const projectKey = project?.project.ref ?? null;
  useDocumentTitle(titlePath(project?.project.name, t('title')));
  const query = useEpicsQuery(projectKey);
  const features = useProjectFeatures();
  const milestones = useMilestoneOptionsQuery(features.milestones ? projectKey : null);
  useLiveRefresh({
    scope: project ? revScope.board(project.project.id) : null,
    targets: [qk.epics(projectKey ?? '')],
  });

  if (!project || !projectKey) return null;

  const epics = query.data ?? [];
  const noEpicType = !hasEpicType(project.issueTypes);

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <div className="px-4 py-3">
        <h1 className="text-lg font-semibold">{t('title')}</h1>
      </div>

      {query.isLoading ? (
        <ListSkeleton className="px-4 py-6" rowClassName="h-12" />
      ) : epics.length === 0 ? (
        <EmptyState
          title={noEpicType ? t('noTypeTitle') : t('emptyTitle')}
          description={noEpicType ? t('noTypeDescription') : t('emptyDescription')}
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto border-t">
          {epics.map((epic) => (
            <EpicRow
              key={epic.id}
              epic={epic}
              projectKey={projectKey}
              milestoneTitle={
                milestones.data?.find((m) => m.id === epic.milestoneId)?.title ?? null
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}
