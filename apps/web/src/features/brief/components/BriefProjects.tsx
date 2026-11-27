import { useTranslations } from 'next-intl';
import type { ProjectHealthRow } from '@/lib/api/endpoints/supervision';
import ProjectHealthBadge from '@/components/common/ProjectHealthBadge';
import { formatShortDate } from '@/utils/dates';

// Each project's health, when it is predicted to finish and its latest update.
export default function BriefProjects({ rows }: { rows: ProjectHealthRow[] }) {
  const t = useTranslations('brief');
  if (rows.length === 0) return null;
  return (
    <section className="mt-8">
      <h2 className="mb-3 text-sm font-semibold">{t('projects')}</h2>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {rows.map((row) => (
          <div key={row.projectId} className="rounded-md border p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="truncate text-sm font-medium" dir="auto">
                {row.projectName}
              </p>
              <ProjectHealthBadge health={row.health} />
            </div>
            {row.predictedFinish && (
              <p className="mt-1 text-xs text-muted-foreground">
                {t('predictedFinish', { date: formatShortDate(row.predictedFinish) })}
              </p>
            )}
            {row.latestUpdate?.excerpt && (
              <p className="mt-1 line-clamp-3 text-xs text-muted-foreground" dir="auto">
                {row.latestUpdate.excerpt}
              </p>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
