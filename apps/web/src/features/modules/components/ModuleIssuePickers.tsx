'use client';

import { useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { Module } from '@/lib/api/endpoints/modules';
import { usePermissions } from '@/hooks/usePermissions';
import { useAddModuleIssues, useRemoveModuleIssue } from '@/services/modules.service';
import { Button } from '@/components/ui/button';
import IssuePickerDialog from '@/components/common/overlay/IssuePickerDialog';

// The add and remove controls on a module's detail page. Both search the project's
// issues with the picker the issue relations use: adding offers the issues outside the
// module, removing the ones inside it.
export default function ModuleIssuePickers({
  mod,
  projectKey,
}: {
  mod: Module;
  projectKey: string;
}) {
  const t = useTranslations('modules.issues');
  const { can } = usePermissions();
  const [picking, setPicking] = useState<'add' | 'remove' | null>(null);
  const add = useAddModuleIssues(projectKey);
  const remove = useRemoveModuleIssue(projectKey);

  if (!can('cycles', 'edit')) return null;
  const adding = picking === 'add';

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="h-7 gap-1 px-2"
        onClick={() => setPicking('add')}
      >
        <Plus className="size-3.5" />
        {t('add')}
      </Button>
      {mod.progress.total > 0 && (
        <Button
          variant="ghost"
          size="sm"
          className="h-7 gap-1 px-2"
          onClick={() => setPicking('remove')}
        >
          <Minus className="size-3.5" />
          {t('remove')}
        </Button>
      )}

      {picking && (
        <IssuePickerDialog
          projectKey={projectKey}
          title={adding ? t('addTitle') : t('removeTitle')}
          prompt={adding ? t('addPrompt') : t('removePrompt')}
          exclude={(hit) => hit.moduleIds.includes(mod.id) === adding}
          onClose={() => setPicking(null)}
          onPick={(hit) => {
            const done = adding
              ? add.mutateAsync({ id: mod.id, issueIds: [hit.id] })
              : remove.mutateAsync({ id: mod.id, issueId: hit.id });
            void done.then(() => setPicking(null)).catch(() => undefined);
          }}
        />
      )}
    </>
  );
}
