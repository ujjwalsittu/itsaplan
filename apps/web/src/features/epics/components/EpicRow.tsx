import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Flag } from 'lucide-react';
import type { EpicRow as Epic } from '@/lib/api/endpoints/issues';
import { issuePath } from '@/utils/paths';
import ProgressBar from '@/components/common/ProgressBar';
import EpicAssignee from './EpicAssignee';
import EpicDates from './EpicDates';
import EpicState from './EpicState';

// One epic as a list row. The whole row opens the issue; the title is also a real
// anchor so middle/cmd-click opens it in a new tab.
export default function EpicRow({
  epic,
  projectKey,
  milestoneTitle,
}: {
  epic: Epic;
  projectKey: string;
  milestoneTitle: string | null;
}) {
  const router = useRouter();
  const href = issuePath(projectKey, epic.sequenceNumber);

  return (
    <div
      onClick={() => router.push(href)}
      className="grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-b px-4 py-2 text-sm hover:bg-accent/40 sm:grid-cols-[minmax(0,1fr)_8rem_10rem_10rem_9rem_9rem]"
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {epic.identifier}
        </span>
        <Link
          href={href}
          dir="auto"
          onClick={(e) => e.stopPropagation()}
          className="truncate font-medium hover:underline"
        >
          {epic.title}
        </Link>
      </div>
      <EpicState columnId={epic.columnId} />
      <EpicAssignee userId={epic.assigneeUserId} />
      <span className="text-xs text-muted-foreground">
        <EpicDates startDate={epic.startDate} dueDate={epic.dueDate} />
      </span>
      <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
        {milestoneTitle && (
          <>
            <Flag className="size-3.5 shrink-0" />
            <span dir="auto" className="truncate">
              {milestoneTitle}
            </span>
          </>
        )}
      </span>
      <ProgressBar progress={epic.progress} />
    </div>
  );
}
