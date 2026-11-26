import { useTranslations } from 'next-intl';
import type { MilestoneStatus as Status } from '@/lib/api/endpoints/milestones';
import { colorDot } from '@/components/common/fields/colorDot';
import { milestoneStatusTone } from '../utils/milestoneStatus';

// The status dot with its label.
export default function MilestoneStatus({ status }: { status: Status }) {
  const t = useTranslations('milestones.status');
  return (
    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
      {colorDot(milestoneStatusTone(status))}
      {t(status)}
    </span>
  );
}
