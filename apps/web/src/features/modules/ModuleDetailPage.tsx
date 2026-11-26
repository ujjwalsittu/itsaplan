'use client';

import { useTranslations } from 'next-intl';
import { useShell } from '@/context/shellContext';
import { Skeleton } from '@/components/ui/skeleton';
import { useModuleQuery } from '@/services/modules.service';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { titlePath, useDocumentTitle } from '@/hooks/useDocumentTitle';
import { qk } from '@/services/queryKeys';
import { revScope } from '@/utils/revScopes';
import ModuleHeader from './components/ModuleHeader';
import ModuleIssuesBoard from './components/ModuleIssuesBoard';

// One module: its header over the board of the issues that belong to it.
export default function ModuleDetailPage({ moduleId }: { moduleId: number }) {
  const t = useTranslations('modules');
  const { project } = useShell();
  const projectKey = project?.project.ref ?? null;
  const query = useModuleQuery(moduleId);
  const mod = query.data;
  useDocumentTitle(titlePath(project?.project.name, !query.isError && mod?.name));

  // A module write bumps the board scope, so its own progress refreshes with it.
  useLiveRefresh({
    scope: project ? revScope.board(project.project.id) : null,
    targets: [qk.module(moduleId), qk.boardIssues(projectKey ?? '')],
  });

  if (!project || !projectKey) return null;
  if (!mod)
    return query.isLoading ? (
      <Skeleton className="m-6 h-8 w-64" />
    ) : (
      <p className="px-6 py-8 text-sm text-muted-foreground">{t('notFound')}</p>
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ModuleHeader mod={mod} projectKey={projectKey} />
      <ModuleIssuesBoard mod={mod} />
    </div>
  );
}
