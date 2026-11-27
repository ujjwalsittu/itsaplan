import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { useMarkBriefSeen } from '@/services/supervision.service';

export default function BriefMarkSeenButton() {
  const t = useTranslations('brief');
  const seen = useMarkBriefSeen();
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={seen.isPending}
      onClick={() => seen.mutate(undefined, { onSuccess: () => toast.success(t('markedSeen')) })}
    >
      {t('markAllSeen')}
    </Button>
  );
}
