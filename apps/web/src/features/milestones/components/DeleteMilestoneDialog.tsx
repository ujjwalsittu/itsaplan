import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import type { Milestone } from '@/lib/api/endpoints/milestones';
import { useDeleteMilestone } from '@/services/milestones.service';
import ConfirmDialog from '@/components/common/overlay/ConfirmDialog';

// Confirm deleting a milestone. Its issues are not deleted with it — they stay in
// the project without a milestone.
export default function DeleteMilestoneDialog({
  milestone,
  projectKey,
  onClose,
  onDeleted,
}: {
  milestone: Milestone;
  projectKey: string;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  const t = useTranslations('milestones.delete');
  const tCommon = useTranslations('common');
  const del = useDeleteMilestone(projectKey);

  return (
    <ConfirmDialog
      title={t('title')}
      confirmLabel={tCommon('delete')}
      onConfirm={async () => {
        await del.mutateAsync(milestone.id);
        toast.success(t('deleted'));
        onClose();
        onDeleted?.();
      }}
      onClose={onClose}
    >
      <p className="text-sm text-muted-foreground">
        {t('description', { milestone: milestone.title, count: milestone.progress.total })}
      </p>
    </ConfirmDialog>
  );
}
