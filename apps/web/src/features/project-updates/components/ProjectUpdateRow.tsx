import { useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import type { ProjectUpdate } from '@/lib/api/endpoints/supervision';
import { useDeleteProjectUpdate } from '@/services/supervision.service';
import ConfirmDialog from '@/components/common/overlay/ConfirmDialog';
import MarkdownEditor from '@/components/common/editor/MarkdownEditor';
import ProjectHealthBadge from '@/components/common/ProjectHealthBadge';
import { Button } from '@/components/ui/button';
import { formatDateTime } from '@/utils/dates';
import ProjectUpdateEditForm from './ProjectUpdateEditForm';

// `canManage` is set where the viewer may change this update: its author, or an owner of
// the project or its team. The API asserts the same.
export default function ProjectUpdateRow({
  update,
  projectKey,
  canManage,
}: {
  update: ProjectUpdate;
  projectKey: string;
  canManage: boolean;
}) {
  const t = useTranslations('projectUpdates');
  const remove = useDeleteProjectUpdate(projectKey);
  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  return (
    <article className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <ProjectHealthBadge health={update.health} />
        <span className="font-medium text-foreground" dir="auto">
          {update.author?.name ?? t('unknownAuthor')}
        </span>
        <time dateTime={update.createdAt}>{formatDateTime(update.createdAt)}</time>
        {canManage && !editing && (
          <div className="ms-auto flex items-center gap-0.5">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setEditing(true)}
              className="h-6 px-2 text-muted-foreground"
              title={t('edit')}
              aria-label={t('edit')}
            >
              <Pencil className="size-3.5" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setConfirmingDelete(true)}
              className="h-6 px-2 text-muted-foreground hover:text-destructive"
              title={t('delete')}
              aria-label={t('delete')}
            >
              <Trash2 className="size-3.5" />
            </Button>
          </div>
        )}
      </div>
      {editing ? (
        <ProjectUpdateEditForm
          projectKey={projectKey}
          update={update}
          onClose={() => setEditing(false)}
        />
      ) : (
        update.body && (
          <div className="mt-2 text-sm" dir="auto">
            {/* Rendered like a comment: a person's note gets none of the agent answer's cards. */}
            <MarkdownEditor key={update.body} defaultValue={update.body} editable={false} />
          </div>
        )
      )}
      {confirmingDelete && (
        <ConfirmDialog
          title={t('deleteTitle')}
          confirmLabel={t('delete')}
          onConfirm={async () => {
            await remove.mutateAsync(update.id);
            toast.success(t('deleted'));
            setConfirmingDelete(false);
          }}
          onClose={() => setConfirmingDelete(false)}
        >
          <p className="text-sm text-muted-foreground">{t('deleteConfirmation')}</p>
        </ConfirmDialog>
      )}
    </article>
  );
}
