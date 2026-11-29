import { useTranslations } from 'next-intl';
import BarList from '@/features/agent-analytics/components/BarList';
import Panel from '@/features/agent-analytics/components/Panel';
import UsageBreakdown from '@/features/agent-analytics/components/UsageBreakdown';
import { formatCost, formatCount } from '@/features/agent-analytics/utils/format';
import AgentAnalyticsExtrasRunTime from './AgentAnalyticsExtrasRunTime';
import type { AgentAnalyticsExtras } from './agentAnalyticsExtras.service';

// Triggers a queued run names; a chat and a trace with no trigger have labels of our own.
const RUN_TRIGGERS = [
  'mention',
  'delegation',
  'field',
  'schedule',
  'manual',
  'api',
  'status',
  'event',
];

export default function AgentAnalyticsExtrasView({ data }: { data: AgentAnalyticsExtras }) {
  const t = useTranslations('edition.agentAnalyticsExtras');
  const tPanel = useTranslations('agentAnalytics.preview');
  const tTrigger = useTranslations('issue.agentRuns.triggers');

  const triggerLabel = (trigger: string) => {
    if (RUN_TRIGGERS.includes(trigger)) return tTrigger(trigger as 'mention');
    return trigger === 'chat' ? t('triggers.chat') : t('triggers.unknown');
  };
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
  const costs = data.byPerson.map((row) => row.cost).filter((cost) => cost != null);

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <UsageBreakdown
        title={tPanel('byPerson.title')}
        description={tPanel('byPerson.description')}
        empty={t('empty.byPerson')}
        items={data.byPerson.map((row) => ({
          ...row,
          key: row.userId,
          label: t('runs', { label: row.name || t('deletedPerson'), runs: row.runs }),
        }))}
        total={{
          inputTokens: sum(data.byPerson.map((row) => row.inputTokens)),
          outputTokens: sum(data.byPerson.map((row) => row.outputTokens)),
          cost: costs.length > 0 ? sum(costs) : null,
        }}
      />
      <Panel title={tPanel('byTrigger.title')} description={tPanel('byTrigger.description')}>
        <BarList
          empty={t('empty.byTrigger')}
          rows={data.byTrigger.map((row) => ({
            key: row.trigger,
            label: t('runs', { label: triggerLabel(row.trigger), runs: row.runs }),
            value: row.runs,
            trailing: formatCost(row.cost),
          }))}
        />
      </Panel>
      <Panel title={tPanel('bySchedule.title')} description={tPanel('bySchedule.description')}>
        <BarList
          empty={t('empty.bySchedule')}
          rows={data.bySchedule.map((row) => ({
            key: String(row.scheduleId),
            label: t('runsFailed', {
              label: row.name || t('deletedSchedule'),
              runs: row.runs,
              failures: row.failures,
            }),
            value: row.runs,
            trailing: formatCost(row.cost),
          }))}
        />
      </Panel>
      <Panel title={tPanel('tools.title')} description={tPanel('tools.description')}>
        <BarList
          empty={t('empty.tools')}
          rows={data.tools.map((row) => ({
            key: row.tool,
            label:
              row.failures > 0
                ? t('failed', { label: row.tool, failures: row.failures })
                : row.tool,
            value: row.calls,
            trailing: formatCount(row.calls),
          }))}
        />
      </Panel>
      <AgentAnalyticsExtrasRunTime data={data} />
    </div>
  );
}
