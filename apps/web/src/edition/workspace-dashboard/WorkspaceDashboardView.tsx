import { useTranslations } from 'next-intl';
import ProjectHealthBadge from '@/components/common/ProjectHealthBadge';
import { formatCount } from '@/features/agent-analytics/utils/format';
import { formatDateTime } from '@/utils/dates';
import { formatMinutes } from '@/utils/estimate';
import WorkspaceDashboardBlock from './WorkspaceDashboardBlock';
import WorkspaceDashboardDaily from './WorkspaceDashboardDaily';
import WorkspaceDashboardFigures from './WorkspaceDashboardFigures';
import WorkspaceDashboardRows from './WorkspaceDashboardRows';
import WorkspaceDashboardSummary from './WorkspaceDashboardSummary';
import type { WorkspaceDashboard } from './workspaceDashboard.service';

export default function WorkspaceDashboardView({ data }: { data: WorkspaceDashboard }) {
  const tBlocks = useTranslations('sections.previews.dashboard.blocks');
  const tStates = useTranslations('display.stateTypes');
  const t = useTranslations('edition.workspaceDashboard');

  return (
    <div className="flex flex-col gap-10">
      <WorkspaceDashboardSummary summary={data.summary} />
      <div className="grid gap-x-12 gap-y-10 lg:grid-cols-12">
        <WorkspaceDashboardDaily
          title={tBlocks('agents')}
          totalLabel={t('runs')}
          days={data.agents.runsPerDay.map((d) => ({ day: d.day, value: d.runs }))}
          top={data.agents.top.map((a) => ({
            key: String(a.agentId),
            label: a.name,
            value: a.runs,
          }))}
          empty={t('empty.agents')}
          format={formatCount}
        />
        <WorkspaceDashboardBlock title={tBlocks('schedules')} className="lg:col-span-5">
          <WorkspaceDashboardRows
            rows={data.schedules.map((s) => ({
              key: String(s.scheduleId),
              label: s.name,
              detail: `${s.agentName} · ${s.projectName}`,
              trailing: formatDateTime(s.nextRunAt),
            }))}
            empty={t('empty.schedules')}
          />
        </WorkspaceDashboardBlock>
        <WorkspaceDashboardDaily
          title={tBlocks('time')}
          totalLabel={t('logged')}
          days={data.time.minutesPerDay.map((d) => ({ day: d.day, value: d.minutes }))}
          top={data.time.top.map((p) => ({ key: p.userId, label: p.name, value: p.minutes }))}
          empty={t('empty.time')}
          format={formatMinutes}
        />
        <WorkspaceDashboardBlock title={tBlocks('flow')} className="lg:col-span-5">
          <WorkspaceDashboardFigures
            figures={[
              { key: 'created', value: formatCount(data.flow.created), label: t('created') },
              { key: 'completed', value: formatCount(data.flow.completed), label: t('completed') },
            ]}
          />
          <WorkspaceDashboardRows
            rows={data.flow.openByState.map((s) => ({
              key: s.stateType,
              label: tStates(s.stateType),
              trailing: formatCount(s.count),
            }))}
            empty={t('empty.flow')}
          />
        </WorkspaceDashboardBlock>
        <WorkspaceDashboardBlock title={tBlocks('projects')} className="lg:col-span-7">
          <WorkspaceDashboardRows
            rows={data.projects.map((p) => ({
              key: String(p.projectId),
              label: `${p.key} · ${p.name}`,
              detail: t('projectLine', { changes: p.activity, open: p.openIssues }),
              trailing: <ProjectHealthBadge health={p.health} />,
            }))}
            empty={t('empty.projects')}
          />
        </WorkspaceDashboardBlock>
        <WorkspaceDashboardBlock title={tBlocks('teams')} className="lg:col-span-5">
          <WorkspaceDashboardRows
            rows={data.teams.map((team) => ({
              key: String(team.teamId),
              label: team.name,
              detail: t('teamLine', { projects: team.projects, members: team.members }),
              trailing: t('open', { count: team.openIssues }),
            }))}
            empty={t('empty.teams')}
          />
        </WorkspaceDashboardBlock>
      </div>
    </div>
  );
}
