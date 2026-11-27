import { useTranslations } from 'next-intl';
import type { Brief } from '@/lib/api/endpoints/supervision';
import { formatShortDate } from '@/utils/dates';

// The milestones due within a week, overdue ones first.
export default function BriefMilestones({ rows }: { rows: Brief['milestonesDue'] }) {
  const t = useTranslations('brief');
  if (rows.length === 0) return null;
  return (
    <section className="mb-6">
      <h2 className="mb-3 text-sm font-semibold">{t('milestonesDue')}</h2>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {rows.map((row) => (
          <div key={row.id} className="w-56 shrink-0 rounded-md border p-3">
            <p className="truncate text-sm font-medium" dir="auto">
              {row.title}
            </p>
            <p className="text-xs text-muted-foreground">
              <span dir="ltr">{row.projectKey}</span> · {formatShortDate(row.targetDate)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {t('milestoneOpen', { open: row.open, total: row.total })}
              {row.assignedToMeOpen > 0 &&
                ` · ${t('milestoneMine', { count: row.assignedToMeOpen })}`}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}
