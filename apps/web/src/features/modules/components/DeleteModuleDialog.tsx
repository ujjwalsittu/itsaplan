import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import type { Module } from '@/lib/api/endpoints/modules';
import { useDeleteModule } from '@/services/modules.service';
import ConfirmDialog from '@/components/common/overlay/ConfirmDialog';

// Confirm deleting a module. Its issues are not deleted with it — they stay in the
// project and leave the module.
export default function DeleteModuleDialog({
  mod,
  projectKey,
  onClose,
  onDeleted,
}: {
  mod: Module;
  projectKey: string;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  const t = useTranslations('modules.delete');
  const tCommon = useTranslations('common');
  const del = useDeleteModule(projectKey);

  return (
    <ConfirmDialog
      title={t('title')}
      confirmLabel={tCommon('delete')}
      onConfirm={async () => {
        await del.mutateAsync(mod.id);
        toast.success(t('deleted'));
        onClose();
        onDeleted?.();
      }}
      onClose={onClose}
    >
      <p className="text-sm text-muted-foreground">
        {t('description', { module: mod.name, count: mod.progress.total })}
      </p>
    </ConfirmDialog>
  );
}
