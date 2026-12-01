import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import ListSkeleton from '@/components/common/skeleton/ListSkeleton';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  useGitUserMappingSuggestionsQuery,
  useSetGitUserMapping,
} from '@/services/gitConnections.service';
import TeamGitUserMappingAddForm from './TeamGitUserMappingAddForm';
import TeamGitUserMappingList from './TeamGitUserMappingList';

export default function TeamGitUserMappingDialog({
  teamId,
  connectionId,
  provider,
  open,
  onOpenChange,
}: {
  teamId: number;
  connectionId: number;
  provider: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations('settings.git');
  const suggestions = useGitUserMappingSuggestionsQuery(teamId, connectionId, open);
  const setMapping = useSetGitUserMapping(teamId, connectionId);

  async function map(providerLogin: string, userId: string | null) {
    await setMapping.mutateAsync({ providerLogin, userId });
    toast.success(t('userMappingSaved'));
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('userMappingsTitle', { provider })}</DialogTitle>
          <DialogDescription>{t('userMappingsHint')}</DialogDescription>
        </DialogHeader>
        {suggestions.isPending ? (
          <ListSkeleton rows={3} rowClassName="h-10" />
        ) : (
          <div className="max-h-[60vh] space-y-4 overflow-y-auto">
            <TeamGitUserMappingList
              logins={suggestions.data?.logins ?? []}
              members={suggestions.data?.members ?? []}
              disabled={setMapping.isPending}
              onMap={(login, userId) => void map(login, userId).catch(() => null)}
            />
            <TeamGitUserMappingAddForm
              members={suggestions.data?.members ?? []}
              disabled={setMapping.isPending}
              onAdd={map}
            />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
