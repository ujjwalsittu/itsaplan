import { useTranslations } from 'next-intl';
import { formatShortDate } from '@/utils/dates';

// A module's start and target days as one phrase, or a plain "no dates" for a
// module that has neither.
export default function ModuleDates({
  startDate,
  targetDate,
}: {
  startDate: string | null;
  targetDate: string | null;
}) {
  const t = useTranslations('modules.dates');
  if (startDate && targetDate)
    return (
      <>{t('range', { start: formatShortDate(startDate), end: formatShortDate(targetDate) })}</>
    );
  if (startDate) return <>{t('starts', { date: formatShortDate(startDate) })}</>;
  if (targetDate) return <>{t('target', { date: formatShortDate(targetDate) })}</>;
  return <>{t('none')}</>;
}
