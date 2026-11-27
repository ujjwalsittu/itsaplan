import { useTranslations } from 'next-intl';
import { ApiError } from '@/lib/api/core/client';
import { Skeleton } from '@/components/ui/skeleton';
import ProgressBar from '@/components/common/ProgressBar';
import ProjectHealthBadge from '@/components/common/ProjectHealthBadge';
import { useFeatureLabel } from '@/hooks/useFeatureLabel';
import { useProjectFeatures } from '@/hooks/useProjectFeatures';
import { useMilestonesQuery } from '@/services/milestones.service';
import { formatShortDate } from '@/utils/dates';

// Every milestone of the project with its progress, health and target date. No
// per-widget config.
export default function MilestoneProgressWidget({ projectKey }: { projectKey: string }) {
  const t = useTranslations('dashboards.milestoneProgress');
  const tMilestones = useTranslations('milestones');
  const tCommon = useTranslations('common');
  const featureLabel = useFeatureLabel();
  const features = useProjectFeatures();
  const { data, isLoading, error } = useMilestonesQuery(features.milestones ? projectKey : null);

  if (!features.milestones) {
    return (
      <p className="py-6 text-center text-sm text-muted-foreground">
        {tCommon('featureOffTitle', { feature: featureLabel('milestones') })}
      </p>
    );
  }

  if (isLoading) {
    return (
      <div className="space-y-2">
        {Array.from({ length: 3 }).map((_, i) => (
          <Skeleton key={i} className="h-7 w-full" />
        ))}
      </div>
    );
  }
  if (error instanceof ApiError && error.status === 403) {
    return <p className="py-6 text-center text-sm text-muted-foreground">{t('noAccess')}</p>;
  }
  if (!data?.length) {
    return <p className="py-6 text-center text-sm text-muted-foreground">{t('empty')}</p>;
  }

  return (
    <ul className="divide-y divide-border/50">
      {data.map((m) => (
        <li key={m.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
          <div className="min-w-0 flex-1">
            <span dir="auto" className="block truncate text-sm">
              {m.title}
            </span>
            <span className="text-xs text-muted-foreground">
              {m.targetDate
                ? tMilestones('target', { date: formatShortDate(m.targetDate) })
                : tMilestones('noTargetDate')}
            </span>
          </div>
          {m.health && <ProjectHealthBadge health={m.health} />}
          <ProgressBar progress={m.progress} />
        </li>
      ))}
    </ul>
  );
}
