'use client';

import { useRouter } from 'next/navigation';
import type { Module } from '@/lib/api/endpoints/modules';
import { modulesPath } from '@/utils/paths';
import ProgressBar from '@/components/common/ProgressBar';
import ModuleActions from './ModuleActions';
import ModuleDates from './ModuleDates';
import ModuleIssuePickers from './ModuleIssuePickers';
import ModuleLead from './ModuleLead';
import ModuleStatus from './ModuleStatus';

// The module detail header: name, status, lead, dates, description and how much of it
// is done. Deleting returns to the list.
export default function ModuleHeader({ mod, projectKey }: { mod: Module; projectKey: string }) {
  const router = useRouter();

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 border-b px-6 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span dir="auto" className="text-sm font-semibold">
          {mod.name}
        </span>
        <ModuleStatus status={mod.status} />
        <ModuleLead userId={mod.leadUserId} />
        <span className="text-xs text-muted-foreground">
          <ModuleDates startDate={mod.startDate} targetDate={mod.targetDate} />
        </span>
        {mod.description && (
          <span dir="auto" className="max-w-md truncate text-xs text-muted-foreground">
            {mod.description}
          </span>
        )}
      </div>
      <div className="flex items-center gap-3">
        <ProgressBar progress={mod.progress} />
        <ModuleIssuePickers mod={mod} projectKey={projectKey} />
        <ModuleActions
          mod={mod}
          projectKey={projectKey}
          onDeleted={() => router.push(modulesPath(projectKey))}
        />
      </div>
    </div>
  );
}
