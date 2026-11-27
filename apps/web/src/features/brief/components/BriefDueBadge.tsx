import { useTranslations } from 'next-intl';
import { formatShortDate } from '@/utils/dates';

// `overdue` comes from the API, which judges it in the reader's time zone.
export default function BriefDueBadge({ due, overdue }: { due: string | null; overdue: boolean }) {
  const t = useTranslations('brief');
  if (!due) return null;
  const date = formatShortDate(due);
  return (
    <span className={overdue ? 'text-xs text-destructive-text' : 'text-xs text-muted-foreground'}>
      {overdue ? t('overdue', { date }) : t('due', { date })}
    </span>
  );
}
