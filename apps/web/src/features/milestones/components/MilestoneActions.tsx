'use client';

import { useState } from 'react';
import { MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { Milestone } from '@/lib/api/endpoints/milestones';
import { usePermissions } from '@/hooks/usePermissions';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import MilestoneFormDialog from './MilestoneFormDialog';
import DeleteMilestoneDialog from './DeleteMilestoneDialog';

// The milestone's overflow menu: edit and delete, for those who may. `onDeleted` is
// the detail page's way back to the list.
export default function MilestoneActions({
  milestone,
  projectKey,
  onDeleted,
}: {
  milestone: Milestone;
  projectKey: string;
  onDeleted?: () => void;
}) {
  const t = useTranslations('milestones');
  const tCommon = useTranslations('common');
  const { can } = usePermissions();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const canEdit = can('cycles', 'edit');
  const canDelete = can('cycles', 'delete');
  if (!canEdit && !canDelete) return null;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={t('options')}
            className="rounded p-0.5 text-muted-foreground/60 hover:text-foreground"
          >
            <MoreHorizontal className="size-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {canEdit && (
            <DropdownMenuItem onClick={() => setEditing(true)}>
              <Pencil className="size-4" />
              {tCommon('edit')}
            </DropdownMenuItem>
          )}
          {canDelete && (
            <>
              {canEdit && <DropdownMenuSeparator />}
              <DropdownMenuItem variant="destructive" onClick={() => setDeleting(true)}>
                <Trash2 className="size-4" />
                {tCommon('delete')}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {editing && (
        <MilestoneFormDialog
          milestone={milestone}
          projectKey={projectKey}
          onClose={() => setEditing(false)}
        />
      )}
      {deleting && (
        <DeleteMilestoneDialog
          milestone={milestone}
          projectKey={projectKey}
          onClose={() => setDeleting(false)}
          onDeleted={onDeleted}
        />
      )}
    </>
  );
}
