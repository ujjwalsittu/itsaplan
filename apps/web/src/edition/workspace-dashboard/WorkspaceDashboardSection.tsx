'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import SectionPageView from '@/components/common/page/SectionPageView';
import FilterChips from '@/components/common/filters/FilterChips';
import FilterMenu, { type FilterSection } from '@/components/common/filters/FilterMenu';
import { Skeleton } from '@/components/ui/skeleton';
import WorkspaceDashboardView from './WorkspaceDashboardView';
import { useWorkspaceDashboardQuery } from './workspaceDashboard.service';

const WINDOWS = [7, 30, 90] as const;
const DEFAULT_DAYS = 30;

// The activity of the teams and projects of a workspace, for its owner and admins.
export default function WorkspaceDashboardSection({ workspaceId }: { workspaceId: number }) {
  const t = useTranslations('sections.previews.dashboard');
  const tPeriod = useTranslations('agentAnalytics');
  const [days, setDays] = useState<number>(DEFAULT_DAYS);
  const { data } = useWorkspaceDashboardQuery(workspaceId, days);
  const filters: FilterSection[] = [
    {
      key: 'period',
      label: tPeriod('period'),
      options: WINDOWS.map((window) => ({
        value: String(window),
        label: tPeriod('window', { days: window }),
      })),
      selected: [String(days)],
      defaultValue: String(DEFAULT_DAYS),
    },
  ];
  const onFilterChange = (_key: string, selected: string[]) =>
    setDays(Number(selected[0] ?? DEFAULT_DAYS));

  return (
    <SectionPageView
      title={t('title')}
      description={t('description')}
      wide
      actions={<FilterMenu sections={filters} onChange={onFilterChange} />}
    >
      {data ? (
        <div className="space-y-6">
          <FilterChips sections={filters} onChange={onFilterChange} />
          <WorkspaceDashboardView data={data} />
        </div>
      ) : (
        <div className="space-y-6">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      )}
    </SectionPageView>
  );
}
