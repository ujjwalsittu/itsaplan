import { useTranslations } from 'next-intl';
import { useProjectHealthQuery } from '@/services/supervision.service';
import ProjectHealthBadge from '@/components/common/ProjectHealthBadge';
import { formatShortDate } from '@/utils/dates';
import { finishVsTarget } from '@/utils/projectHealth';

// The current health and the forecast against the project's target date.
export default function ProjectUpdatesHeader({ projectKey }: { projectKey: string }) {
  const t = useTranslations('projectUpdates');
  const health = useProjectHealthQuery(projectKey).data;
  const verdict = health ? finishVsTarget(health.predictedFinish, health.target) : null;

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
      <h1 className="text-lg font-semibold">{t('title')}</h1>
      {health && <ProjectHealthBadge health={health.health} />}
      {health && (
        <p className="text-xs text-muted-foreground">
          {health.predictedFinish
            ? t('predictedFinish', { date: formatShortDate(health.predictedFinish) })
            : t('noForecast')}
          {health.target && ` · ${t('target', { date: formatShortDate(health.target) })}`}
          {verdict && ` · ${t(verdict)}`}
        </p>
      )}
    </div>
  );
}
