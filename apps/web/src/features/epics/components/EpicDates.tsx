import { useTranslations } from 'next-intl';
import { formatShortDate } from '@/utils/dates';

// An epic's start and due days as one phrase, or a plain "no dates".
export default function EpicDates({
  startDate,
  dueDate,
}: {
  startDate: string | null;
  dueDate: string | null;
}) {
  const t = useTranslations('epics.dates');
  if (startDate && dueDate)
    return <>{t('range', { start: formatShortDate(startDate), end: formatShortDate(dueDate) })}</>;
  if (startDate) return <>{t('starts', { date: formatShortDate(startDate) })}</>;
  if (dueDate) return <>{t('due', { date: formatShortDate(dueDate) })}</>;
  return <>{t('none')}</>;
}
