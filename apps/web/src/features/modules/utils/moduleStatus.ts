import type { ModuleStatus } from '@/lib/api/endpoints/modules';

// The statuses in lifecycle order, as the status picker lists them. The label of a
// status is a message under `modules.status`.
export const MODULE_STATUS_ORDER: ModuleStatus[] = [
  'backlog',
  'planned',
  'in_progress',
  'paused',
  'completed',
  'canceled',
];

// The color a module's status is shown in, as raw hex so it drives a dot and a text
// color alike.
const TONE: Record<ModuleStatus, string> = {
  backlog: '#9ca3af',
  planned: '#6366f1',
  in_progress: '#f59e0b',
  paused: '#a855f7',
  completed: '#22c55e',
  canceled: '#ef4444',
};

export const moduleStatusTone = (status: ModuleStatus): string => TONE[status];
