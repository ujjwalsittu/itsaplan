import { useTranslations } from 'next-intl';
import { formatShortDate, toDateStr } from '@/utils/dates';
import { dueLabel } from '../utils/brief';

export default function BriefDueBadge({ due }: { due: string | null }) {
  const t = useTranslations('brief');
  const label = dueLabel(due, toDateStr(new Date()));
  if (!label) return null;
  const date = formatShortDate(label.date);
  return (
    <span
      className={
        label.kind === 'overdue' ? 'text-xs text-destructive-text' : 'text-xs text-muted-foreground'
      }
    >
      {label.kind === 'overdue' ? t('overdue', { date }) : t('due', { date })}
    </span>
  );
}
