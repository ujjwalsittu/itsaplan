'use client';

import { useState } from 'react';
import { CheckCheck, ListFilter, MoreHorizontal, SlidersHorizontal, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  ACTION_TYPES,
  type NotificationFilters,
  type NotificationType,
} from '@/lib/api/endpoints/notifications';
import { Button } from '@/components/ui/button';
import { withPriority } from '../utils/inboxPriority';
import InboxDeleteCompletedDialog from './InboxDeleteCompletedDialog';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

const TYPES: NotificationType[] = [
  'assigned',
  'mentioned',
  'commented',
  'state_changed',
  'reacted',
  'decision',
];

// The inbox list header: title with unread count, a type filter, display toggles
// (show read / snoozed), and the bulk-action menu.
export default function InboxToolbar({
  unread,
  filters,
  onFiltersChange,
  onMarkAllRead,
  onDeleteRead,
  onDeleteCompleted,
}: {
  unread: number;
  filters: NotificationFilters;
  onFiltersChange: (next: NotificationFilters) => void;
  onMarkAllRead: () => void;
  onDeleteRead: () => void;
  onDeleteCompleted: () => Promise<void>;
}) {
  const t = useTranslations('inbox');
  const tCommon = useTranslations('common');
  const [confirmingDeleteCompleted, setConfirmingDeleteCompleted] = useState(false);
  const selectedTypes = filters.types ?? [];
  const actionView = filters.priority === 'action';

  const toggleType = (type: NotificationType) => {
    const next = selectedTypes.includes(type)
      ? selectedTypes.filter((t) => t !== type)
      : [...selectedTypes, type];
    onFiltersChange({ ...filters, types: next.length ? next : undefined });
  };

  return (
    <div className="flex items-center justify-between border-b px-4 py-3">
      <div className="flex items-center gap-2">
        <span className="text-sm font-semibold">{t('title')}</span>
        {unread > 0 && <span className="text-xs text-muted-foreground">{unread}</span>}
        <div className="flex items-center gap-0.5">
          {([undefined, 'action'] as const).map((priority) => (
            <Button
              key={priority ?? 'all'}
              variant={filters.priority === priority ? 'secondary' : 'ghost'}
              size="sm"
              className="h-7 px-2 text-xs"
              aria-pressed={filters.priority === priority}
              onClick={() => onFiltersChange(withPriority(filters, priority))}
            >
              {t(priority ? 'needsAction' : 'allNotifications')}
            </Button>
          ))}
        </div>
      </div>
      <div className="flex items-center gap-1">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="size-7" title={t('filter')}>
              <ListFilter />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>{t('notificationType')}</DropdownMenuLabel>
            {(actionView ? ACTION_TYPES : TYPES).map((type) => (
              <DropdownMenuCheckboxItem
                key={type}
                checked={selectedTypes.includes(type)}
                onCheckedChange={() => toggleType(type)}
                onSelect={(e) => e.preventDefault()}
              >
                {t(`types.${type}`)}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        {!actionView && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="size-7" title={t('display')}>
                <SlidersHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuCheckboxItem
                checked={filters.includeRead !== false}
                onCheckedChange={(v) => onFiltersChange({ ...filters, includeRead: v })}
                onSelect={(e) => e.preventDefault()}
              >
                {t('showRead')}
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem
                checked={filters.includeSnoozed === true}
                onCheckedChange={(v) => onFiltersChange({ ...filters, includeSnoozed: v })}
                onSelect={(e) => e.preventDefault()}
              >
                {t('showSnoozed')}
              </DropdownMenuCheckboxItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="size-7" title={tCommon('more')}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onMarkAllRead}>
              <CheckCheck />
              {t('markAllRead')}
            </DropdownMenuItem>
            {!actionView && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={onDeleteRead}>
                  <Trash2 />
                  {t('deleteAllRead')}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setConfirmingDeleteCompleted(true)}>
                  <Trash2 />
                  {t('deleteAllCompleted')}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {confirmingDeleteCompleted && (
        <InboxDeleteCompletedDialog
          onConfirm={onDeleteCompleted}
          onClose={() => setConfirmingDeleteCompleted(false)}
        />
      )}
    </div>
  );
}
