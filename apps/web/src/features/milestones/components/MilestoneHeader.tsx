'use client';

import { useRouter } from 'next/navigation';
import type { Milestone } from '@/lib/api/endpoints/milestones';
import { milestonesPath } from '@/utils/paths';
import ProgressBar from '@/components/common/ProgressBar';
import ProjectHealthBadge from '@/components/common/ProjectHealthBadge';
import MilestoneActions from './MilestoneActions';
import MilestoneStatus from './MilestoneStatus';
import MilestoneTargetDate from './MilestoneTargetDate';

// The milestone detail header: title, status, target date, description and how much
// of it is done. Deleting returns to the list.
export default function MilestoneHeader({
  milestone,
  projectKey,
}: {
  milestone: Milestone;
  projectKey: string;
}) {
  const router = useRouter();

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 border-b px-6 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span dir="auto" className="text-sm font-semibold">
          {milestone.title}
        </span>
        <MilestoneStatus status={milestone.status} />
        {milestone.health && <ProjectHealthBadge health={milestone.health} />}
        <span className="text-xs text-muted-foreground">
          <MilestoneTargetDate targetDate={milestone.targetDate} />
        </span>
        {milestone.description && (
          <span dir="auto" className="max-w-md truncate text-xs text-muted-foreground">
            {milestone.description}
          </span>
        )}
      </div>
      <div className="flex items-center gap-3">
        <ProgressBar progress={milestone.progress} />
        <MilestoneActions
          milestone={milestone}
          projectKey={projectKey}
          onDeleted={() => router.push(milestonesPath(projectKey))}
        />
      </div>
    </div>
  );
}
