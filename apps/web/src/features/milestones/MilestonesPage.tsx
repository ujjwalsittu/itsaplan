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
import { useMilestonesQuery } from '@/services/milestones.service';
import { qk } from '@/services/queryKeys';
import { revScope } from '@/utils/revScopes';
import MilestoneFormDialog from './components/MilestoneFormDialog';
import MilestoneRow from './components/MilestoneRow';

// A project's milestones, in the order the API returns them, each with its status,
// target date and progress.
export default function MilestonesPage() {
  const t = useTranslations('milestones');
  const { project } = useShell();
  const { can } = usePermissions();
  const [creating, setCreating] = useState(false);

  const projectKey = project?.project.ref ?? null;
  const query = useMilestonesQuery(projectKey);
  useLiveRefresh({
    scope: project ? revScope.board(project.project.id) : null,
    targets: [qk.milestones(projectKey ?? '')],
  });

  if (!project || !projectKey) return null;

  const milestones = query.data ?? [];
  const canCreate = can('cycles', 'create');
  const newButton = canCreate && (
    <Button size="sm" className="h-8 gap-1.5" onClick={() => setCreating(true)}>
      <Plus className="size-3.5" />
      {t('newMilestone')}
    </Button>
  );

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-4 py-3">
        <h1 className="text-lg font-semibold">{t('title')}</h1>
        {milestones.length > 0 && newButton}
      </div>

      {query.isLoading ? (
        <ListSkeleton className="px-4 py-6" rowClassName="h-12" />
      ) : milestones.length === 0 ? (
        <EmptyState title={t('emptyTitle')} description={t('emptyDescription')}>
          {newButton}
        </EmptyState>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto border-t">
          {milestones.map((m) => (
            <MilestoneRow key={m.id} milestone={m} projectKey={projectKey} />
          ))}
        </div>
      )}

      {creating && (
        <MilestoneFormDialog projectKey={projectKey} onClose={() => setCreating(false)} />
      )}
    </div>
  );
}
