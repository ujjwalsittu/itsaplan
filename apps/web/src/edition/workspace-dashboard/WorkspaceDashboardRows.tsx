import type { ReactNode } from 'react';
import PanelEmpty from '@/features/agent-analytics/components/PanelEmpty';

export interface WorkspaceDashboardRow {
  key: string;
  label: string;
  detail?: string;
  trailing: ReactNode;
}

export default function WorkspaceDashboardRows({
  rows,
  empty,
}: {
  rows: WorkspaceDashboardRow[];
  empty: string;
}) {
  if (rows.length === 0) return <PanelEmpty label={empty} />;
  return (
    <ul>
      {rows.map((row) => (
        <li
          key={row.key}
          className="flex items-center justify-between gap-4 border-b border-border/60 py-2.5"
        >
          <div className="min-w-0 flex-1">
            <p dir="auto" className="truncate text-sm">
              {row.label}
            </p>
            {row.detail && <p className="truncate text-xs text-muted-foreground">{row.detail}</p>}
          </div>
          <div className="shrink-0 text-sm text-muted-foreground tabular-nums">{row.trailing}</div>
        </li>
      ))}
    </ul>
  );
}
