import { CartesianGrid, Line, LineChart, XAxis } from 'recharts';
import { useTranslations } from 'next-intl';
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart';
import Panel from '@/features/agent-analytics/components/Panel';
import PanelEmpty from '@/features/agent-analytics/components/PanelEmpty';
import { bucketLabel } from '@/features/agent-analytics/utils/format';
import type { AgentAnalyticsExtras } from './agentAnalyticsExtras.service';

const SERIES_COLOR = { median: '#6366f1', p95: '#f59e0b' };

// Seconds under a minute, minutes above, in the viewer's number format.
function formatRunTime(ms: number): string {
  const minutes = ms >= 60_000;
  return new Intl.NumberFormat(undefined, {
    style: 'unit',
    unit: minutes ? 'minute' : 'second',
    unitDisplay: 'narrow',
    maximumFractionDigits: 1,
  }).format(minutes ? ms / 60_000 : ms / 1000);
}

// The median and 95th percentile run time per day of the window.
export default function AgentAnalyticsExtrasRunTime({ data }: { data: AgentAnalyticsExtras }) {
  const t = useTranslations('edition.agentAnalyticsExtras');
  const tPanel = useTranslations('agentAnalytics.preview');
  const config: ChartConfig = {
    median: { label: t('series.median'), color: SERIES_COLOR.median },
    p95: { label: t('series.p95'), color: SERIES_COLOR.p95 },
  };
  const chartData = data.runTime.map((row) => ({
    label: bucketLabel(data, row.day),
    median: row.medianMs,
    p95: row.p95Ms,
  }));

  return (
    <Panel title={tPanel('latency.title')} description={tPanel('latency.description')}>
      {chartData.length === 0 ? (
        <PanelEmpty label={t('empty.runTime')} />
      ) : (
        // Recharts does not read the document direction, so the chart stays left to right.
        <ChartContainer dir="ltr" config={config} className="h-[200px] w-full">
          <LineChart data={chartData}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} fontSize={11} />
            <ChartTooltip
              content={<ChartTooltipContent formatter={(value) => formatRunTime(Number(value))} />}
            />
            {(['median', 'p95'] as const).map((key) => (
              <Line
                key={key}
                dataKey={key}
                type="monotone"
                stroke={`var(--color-${key})`}
                strokeWidth={2}
                dot={false}
              />
            ))}
          </LineChart>
        </ChartContainer>
      )}
    </Panel>
  );
}
