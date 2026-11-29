'use client';

import { useTranslations } from 'next-intl';
import { formatCost } from '@/features/agent-analytics/utils/format';
import { daysInMonth } from './aiBudgetMonths';

const WIDTH = 300;
const HEIGHT = 100;

// The spend of the month added up day by day, the forecast on to the month's end, and the
// workspace limit across the chart when there is one.
export default function AiBudgetsSpendChart({
  month,
  dailySpend,
  forecast,
  limit,
}: {
  month: string;
  dailySpend: { day: string; cost: number }[];
  forecast: number;
  limit: number | null;
}) {
  const t = useTranslations('edition.aiBudgets.chart');
  const days = daysInMonth(month);
  let total = 0;
  const cumulative = dailySpend.map((d) => (total += d.cost));
  const top = Math.max(total, forecast, limit ?? 0, 0.01) * 1.1;
  const x = (day: number) => (day / days) * WIDTH;
  const y = (value: number) => HEIGHT - (value / top) * HEIGHT;
  const spent = [`0,${HEIGHT}`, ...cumulative.map((value, i) => `${x(i + 1)},${y(value)}`)];
  const showForecast = dailySpend.length > 0 && dailySpend.length < days;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 bg-primary" />
          {t('spent')}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-0 w-4 border-t-2 border-dashed border-muted-foreground" />
          {t('forecast')}
        </span>
        {limit != null && (
          <span className="flex items-center gap-1.5">
            <span className="h-0.5 w-4 bg-destructive/60" />
            {t('limit', { amount: formatCost(limit) })}
          </span>
        )}
      </div>
      <svg
        role="img"
        aria-label={t('label')}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        className="h-[240px] w-full overflow-visible"
      >
        {[25, 50, 75, 100].map((line) => (
          <line
            key={line}
            x1={0}
            x2={WIDTH}
            y1={line}
            y2={line}
            className="stroke-border"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {limit != null && (
          <line
            x1={0}
            x2={WIDTH}
            y1={y(limit)}
            y2={y(limit)}
            className="stroke-destructive/60"
            vectorEffect="non-scaling-stroke"
          />
        )}
        <polyline
          points={spent.join(' ')}
          fill="none"
          strokeWidth={2}
          className="stroke-primary"
          vectorEffect="non-scaling-stroke"
        />
        {showForecast && (
          <polyline
            points={`${x(dailySpend.length)},${y(total)} ${WIDTH},${y(forecast)}`}
            fill="none"
            strokeWidth={2}
            strokeDasharray="4 4"
            className="stroke-muted-foreground"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
    </div>
  );
}
