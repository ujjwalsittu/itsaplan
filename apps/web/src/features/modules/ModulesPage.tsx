'use client';

import { useState } from 'react';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useShell } from '@/context/shellContext';
import { usePermissions } from '@/hooks/usePermissions';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/common/page/EmptyState';
import ListSkeleton from '@/components/common/skeleton/ListSkeleton';
import { useModulesQuery } from '@/services/modules.service';
import { qk } from '@/services/queryKeys';
import { revScope } from '@/utils/revScopes';
import ModuleFormDialog from './components/ModuleFormDialog';
import ModuleRow from './components/ModuleRow';

// A project's modules, in the order the API returns them, each with its status, lead,
// dates and progress.
export default function ModulesPage() {
  const t = useTranslations('modules');
  const { project } = useShell();
  const { can } = usePermissions();
  const [creating, setCreating] = useState(false);

  const projectKey = project?.project.ref ?? null;
  const query = useModulesQuery(projectKey);
  useLiveRefresh({
    scope: project ? revScope.board(project.project.id) : null,
    targets: [qk.modules(projectKey ?? '')],
  });

  if (!project || !projectKey) return null;

  const modules = query.data ?? [];
  const canCreate = can('cycles', 'create');
  const newButton = canCreate && (
    <Button size="sm" className="h-8 gap-1.5" onClick={() => setCreating(true)}>
      <Plus className="size-3.5" />
      {t('newModule')}
    </Button>
  );

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-4 py-3">
        <h1 className="text-lg font-semibold">{t('title')}</h1>
        {modules.length > 0 && newButton}
      </div>

      {query.isLoading ? (
        <ListSkeleton className="px-4 py-6" rowClassName="h-12" />
      ) : modules.length === 0 ? (
        <EmptyState title={t('emptyTitle')} description={t('emptyDescription')}>
          {newButton}
        </EmptyState>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto border-t">
          {modules.map((m) => (
            <ModuleRow key={m.id} mod={m} projectKey={projectKey} />
          ))}
        </div>
      )}

      {creating && <ModuleFormDialog projectKey={projectKey} onClose={() => setCreating(false)} />}
    </div>
  );
}
