import { ACTION_TYPES, type NotificationFilters } from '@/lib/api/endpoints/notifications';

export function actionPreset(filters: NotificationFilters): NotificationFilters {
  const types = filters.types?.filter((type) => ACTION_TYPES.includes(type));
  return {
    ...filters,
    types: types?.length ? types : ACTION_TYPES,
    includeRead: false,
    includeSnoozed: false,
  };
}

export function isActionPreset(filters: NotificationFilters): boolean {
  return (
    filters.includeRead === false &&
    !filters.includeSnoozed &&
    !!filters.types?.length &&
    filters.types.every((type) => ACTION_TYPES.includes(type))
  );
}
