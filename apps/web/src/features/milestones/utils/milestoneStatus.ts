import type { MilestoneStatus } from '@/lib/api/endpoints/milestones';

// The color a milestone's status is shown in, as raw hex so it drives a dot and a
// text color alike. The label of a status is a message under `milestones.status`.
const TONE: Record<MilestoneStatus, string> = {
  upcoming: '#6366f1',
  overdue: '#ef4444',
  completed: '#22c55e',
};

export const milestoneStatusTone = (status: MilestoneStatus): string => TONE[status];
