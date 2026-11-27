'use client';

import { useTranslations } from 'next-intl';
import { useShell } from '@/context/shellContext';
import { titlePath, useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { usePermissions } from '@/hooks/usePermissions';
import { useSession } from '@/lib/auth-client';
import { qk } from '@/services/queryKeys';
import { revScope } from '@/utils/revScopes';
import { useProjectUpdatesQuery } from '@/services/supervision.service';
import ListSkeleton from '@/components/common/skeleton/ListSkeleton';
import { EmptyState } from '@/components/common/page/EmptyState';
import ProjectUpdateForm from './components/ProjectUpdateForm';
import ProjectUpdateRow from './components/ProjectUpdateRow';
import ProjectUpdatesHeader from './components/ProjectUpdatesHeader';

// A project's status updates, newest first, under its current health and forecast. The list
// refetches when the project's board scope moves, which a post, an edit and a delete bump.
export default function ProjectUpdatesPage() {
  const t = useTranslations('projectUpdates');
  const { project } = useShell();
  const { can, isAdmin } = usePermissions();
  const { data: session } = useSession();
  const projectKey = project?.project.ref ?? null;
  useDocumentTitle(titlePath(project?.project.name, t('title')));
  const query = useProjectUpdatesQuery(projectKey);
  useLiveRefresh({
    scope: project ? revScope.board(project.project.id) : null,
    targets: [qk.projectUpdates(projectKey ?? ''), qk.projectHealth(projectKey ?? '')],
  });

  if (!project || !projectKey) return null;
  const updates = query.data ?? [];

  return (
    <div className="flex flex-1 flex-col overflow-y-auto">
      <ProjectUpdatesHeader projectKey={projectKey} />
      {can('work_items', 'edit') && <ProjectUpdateForm projectKey={projectKey} />}
      {query.isLoading ? (
        <ListSkeleton className="px-4 py-6" rowClassName="h-16" />
      ) : query.isError ? (
        <p className="px-4 py-6 text-sm text-muted-foreground">{t('loadFailed')}</p>
      ) : updates.length === 0 ? (
        <EmptyState title={t('emptyTitle')} description={t('emptyDescription')} />
      ) : (
        <div className="divide-y border-t">
          {updates.map((update) => (
            <ProjectUpdateRow
              key={update.id}
              update={update}
              projectKey={projectKey}
              canManage={
                can('work_items', 'edit') && (isAdmin || update.author?.id === session?.user.id)
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}
