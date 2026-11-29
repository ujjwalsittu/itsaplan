'use client';

import { useTranslations } from 'next-intl';
import { formatCost } from '@/features/agent-analytics/utils/format';
import AiBudgetsSpendChart from './AiBudgetsSpendChart';
import type { WorkspaceAiBudgets } from './aiBudgets.service';

// The whole workspace: spent, limit, left and forecast for the month, and the spend chart.
export default function AiBudgetsSummary({ data }: { data: WorkspaceAiBudgets }) {
  const t = useTranslations('sections.previews.agentBudgets');
  const tBudgets = useTranslations('edition.aiBudgets');
  const noLimit = tBudgets('noLimit');
  const figures = [
    { key: 'spent', value: formatCost(data.spent) },
    { key: 'limit', value: data.limit == null ? noLimit : formatCost(data.limit) },
    { key: 'left', value: data.left == null ? noLimit : formatCost(data.left) },
    { key: 'forecast', value: formatCost(data.forecast) },
  ] as const;

  return (
    <section className="flex flex-col gap-5">
      <header className="border-b border-border pb-3">
        <h2 className="text-base font-semibold">{t('workspace')}</h2>
      </header>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(12rem,1fr))] gap-6">
        {figures.map((figure) => (
          <div key={figure.key} className="flex flex-col gap-2">
            <span className="text-xs text-muted-foreground">{t(`figures.${figure.key}`)}</span>
            <span
              data-figure={figure.key}
              className="text-3xl font-semibold tracking-tight tabular-nums"
            >
              {figure.value}
            </span>
          </div>
        ))}
      </div>
      <AiBudgetsSpendChart
        month={data.month}
        dailySpend={data.dailySpend}
        forecast={data.forecast}
        limit={data.limit}
      />
    </section>
  );
}
