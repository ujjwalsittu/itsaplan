import { useTranslations } from 'next-intl';
import { formatShortDate } from '@/utils/dates';

// A milestone's target day, or a plain "no target date" for one that has none.
export default function MilestoneTargetDate({ targetDate }: { targetDate: string | null }) {
  const t = useTranslations('milestones');
  return <>{targetDate ? t('target', { date: formatShortDate(targetDate) }) : t('noTargetDate')}</>;
}
