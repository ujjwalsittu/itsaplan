'use client';

import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import ConfirmDialog from '@/components/common/overlay/ConfirmDialog';
import { type AiBudget, useDeleteAiBudget } from './aiBudgets.service';

export default function AiBudgetsDeleteDialog({
  workspaceId,
  budget,
  onClose,
}: {
  workspaceId: number;
  budget: AiBudget;
  onClose: () => void;
}) {
  const t = useTranslations('edition.aiBudgets.deleteDialog');
  const remove = useDeleteAiBudget(workspaceId);

  return (
    <ConfirmDialog
      title={t('title', { name: budget.name })}
      confirmLabel={t('confirm')}
      onClose={onClose}
      onConfirm={async () => {
        await remove.mutateAsync(budget.id);
        toast.success(t('deleted'));
        onClose();
      }}
    >
      <p className="text-sm text-muted-foreground">{t('description')}</p>
    </ConfirmDialog>
  );
}
