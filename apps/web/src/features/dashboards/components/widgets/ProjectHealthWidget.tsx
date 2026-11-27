import { useTranslations } from 'next-intl';
import { Skeleton } from '@/components/ui/skeleton';
import ProjectHealthBadge from '@/components/common/ProjectHealthBadge';
import { useProjectHealthQuery } from '@/services/supervision.service';
import { formatShortDate } from '@/utils/dates';
import { finishVsTarget } from '@/utils/projectHealth';

// The project's health, the predicted finish against its target date and the excerpt
// of the latest status update. No per-widget config.
export default function ProjectHealthWidget({ projectKey }: { projectKey: string }) {
  const t = useTranslations('projectUpdates');
  const tWidget = useTranslations('dashboards.projectHealth');
  const { data, isLoading } = useProjectHealthQuery(projectKey);
  if (isLoading || !data) return <Skeleton className="h-16 w-full" />;
  const verdict = finishVsTarget(data.predictedFinish, data.target);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <ProjectHealthBadge health={data.health} />
        <p className="text-xs text-muted-foreground">
          {data.predictedFinish
            ? t('predictedFinish', { date: formatShortDate(data.predictedFinish) })
            : t('noForecast')}
          {data.target && ` · ${t('target', { date: formatShortDate(data.target) })}`}
          {verdict && ` · ${t(verdict)}`}
        </p>
      </div>
      {data.latestUpdate ? (
        <p dir="auto" className="line-clamp-4 text-sm">
          {data.latestUpdate.excerpt}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">{tWidget('noUpdate')}</p>
      )}
    </div>
  );
}
