import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { Milestone } from '@/lib/api/endpoints/milestones';
import { milestonePath } from '@/utils/paths';
import ProgressBar from '@/components/common/ProgressBar';
import ProjectHealthBadge from '@/components/common/ProjectHealthBadge';
import MilestoneActions from './MilestoneActions';
import MilestoneStatus from './MilestoneStatus';
import MilestoneTargetDate from './MilestoneTargetDate';

// One milestone as a list row. The whole row navigates to the milestone; the title is
// also a real anchor so middle/cmd-click opens it in a new tab.
export default function MilestoneRow({
  milestone,
  projectKey,
}: {
  milestone: Milestone;
  projectKey: string;
}) {
  const router = useRouter();
  const href = milestonePath(projectKey, milestone.id);

  return (
    <div
      onClick={() => router.push(href)}
      className="grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-b px-4 py-2 text-sm hover:bg-accent/40 sm:grid-cols-[minmax(0,1fr)_7rem_6rem_9rem_9rem_2rem]"
    >
      <Link
        href={href}
        dir="auto"
        onClick={(e) => e.stopPropagation()}
        className="truncate font-medium hover:underline"
      >
        {milestone.title}
      </Link>
      <MilestoneStatus status={milestone.status} />
      <div className="hidden sm:block">
        {milestone.health && <ProjectHealthBadge health={milestone.health} />}
      </div>
      <span className="text-xs text-muted-foreground">
        <MilestoneTargetDate targetDate={milestone.targetDate} />
      </span>
      <ProgressBar progress={milestone.progress} />
      <div onClick={(e) => e.stopPropagation()} className="flex justify-end">
        <MilestoneActions milestone={milestone} projectKey={projectKey} />
      </div>
    </div>
  );
}
