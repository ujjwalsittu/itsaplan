import { useTranslations } from 'next-intl';
import { formatCount } from '@/features/agent-analytics/utils/format';
import { formatSize } from '@/utils/fileSize';
import type { WorkspaceDashboard } from './workspaceDashboard.service';

export default function WorkspaceDashboardSummary({
  summary,
}: {
  summary: WorkspaceDashboard['summary'];
}) {
  const t = useTranslations('sections.previews.dashboard.summary');
  const counts = [
    ['teams', summary.teams],
    ['projects', summary.projects],
    ['people', summary.people],
    ['agents', summary.agents],
  ] as const;
  const totals = [
    ['openIssues', formatCount(summary.openIssues)],
    ['storage', summary.storageBytes == null ? '—' : formatSize(summary.storageBytes)],
  ] as const;

  return (
    <div className="flex flex-wrap gap-y-4 rounded-xl bg-muted/50 py-4">
      <div className="grid min-w-0 flex-[4_1_440px] grid-cols-4 gap-4 px-6">
        {counts.map(([key, value]) => (
          <div key={key} className="min-w-0 space-y-1.5">
            <p className="text-2xl font-semibold tabular-nums">{formatCount(value)}</p>
            <p className="truncate text-sm text-muted-foreground">{t(key)}</p>
          </div>
        ))}
      </div>
      <div className="grid min-w-0 flex-[2_1_240px] grid-cols-2 gap-4 border-s border-border/60 px-6">
        {totals.map(([key, value]) => (
          <div key={key} className="min-w-0 space-y-1.5">
            <p className="text-2xl font-semibold tabular-nums">{value}</p>
            <p className="truncate text-sm text-muted-foreground">{t(key)}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
