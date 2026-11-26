import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { Module } from '@/lib/api/endpoints/modules';
import { modulePath } from '@/utils/paths';
import ProgressBar from '@/components/common/ProgressBar';
import ModuleActions from './ModuleActions';
import ModuleDates from './ModuleDates';
import ModuleLead from './ModuleLead';
import ModuleStatus from './ModuleStatus';

// One module as a list row. The whole row navigates to the module; the name is also a
// real anchor so middle/cmd-click opens it in a new tab.
export default function ModuleRow({ mod, projectKey }: { mod: Module; projectKey: string }) {
  const router = useRouter();
  const href = modulePath(projectKey, mod.id);

  return (
    <div
      onClick={() => router.push(href)}
      className="grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-b px-4 py-2 text-sm hover:bg-accent/40 sm:grid-cols-[minmax(0,1fr)_7rem_9rem_10rem_9rem_2rem]"
    >
      <Link
        href={href}
        dir="auto"
        onClick={(e) => e.stopPropagation()}
        className="truncate font-medium hover:underline"
      >
        {mod.name}
      </Link>
      <ModuleStatus status={mod.status} />
      <ModuleLead userId={mod.leadUserId} />
      <span className="text-xs text-muted-foreground">
        <ModuleDates startDate={mod.startDate} targetDate={mod.targetDate} />
      </span>
      <ProgressBar progress={mod.progress} />
      <div onClick={(e) => e.stopPropagation()} className="flex justify-end">
        <ModuleActions mod={mod} projectKey={projectKey} />
      </div>
    </div>
  );
}
