import { ACTION_TYPES, type NotificationFilters } from '@/lib/api/endpoints/notifications';

// The action view lists only the action types, so a stored type filter outside them
// would hide every row with no way to clear it in that view.
export function withPriority(
  filters: NotificationFilters,
  priority: NotificationFilters['priority'],
): NotificationFilters {
  if (priority !== 'action') return { ...filters, priority };
  const types = filters.types?.filter((type) => ACTION_TYPES.includes(type));
  return { ...filters, types: types?.length ? types : undefined, priority };
}
