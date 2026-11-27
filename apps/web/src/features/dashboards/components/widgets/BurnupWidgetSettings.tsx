import { useTranslations } from 'next-intl';
import { useShell } from '@/context/shellContext';
import type { WidgetConfig } from '@/utils/dashboardWidgets';
import { useInitiativeOptionsQuery } from '@/services/initiatives.service';
import { useProjectFeatures } from '@/hooks/useProjectFeatures';
import { useMilestoneOptionsQuery } from '@/services/milestones.service';
import { useModuleOptionsQuery } from '@/services/modules.service';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const DAY_OPTIONS = [30, 60, 90, 180, 365];
const FORECAST_OPTIONS = [2, 4, 8];
const FORECAST_SHAPES = ['line', 'range'] as const;
const WHOLE_PROJECT = 'all';

// The window in days, the initiative, milestone and module (or the whole project), how many recent
// weeks the closing rate is taken from, and whether the forecast is drawn as one
// line or as a range of about ±40% around it.
export default function BurnupWidgetSettings({
  config,
  onConfigChange,
}: {
  config: WidgetConfig;
  onConfigChange: (config: WidgetConfig) => void;
}) {
  const t = useTranslations('dashboards');
  const { project } = useShell();
  const days = config.days ?? 90;
  const forecastWeeks = config.forecastWeeks ?? 4;
  const forecast = config.forecast ?? 'range';
  const initiativeId = config.initiativeId ?? null;
  const { data: initiatives } = useInitiativeOptionsQuery(project?.project.key ?? null, {
    include: initiativeId ?? undefined,
  });
  const milestoneId = config.milestoneId ?? null;
  const moduleId = config.moduleId ?? null;
  const features = useProjectFeatures();
  const { data: milestones } = useMilestoneOptionsQuery(
    features.milestones ? (project?.project.key ?? null) : null,
  );
  const { data: modules } = useModuleOptionsQuery(
    features.modules ? (project?.project.key ?? null) : null,
  );
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select value={String(days)} onValueChange={(v) => onConfigChange({ days: Number(v) })}>
        <SelectTrigger size="sm" className="w-[130px]">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {DAY_OPTIONS.map((d) => (
            <SelectItem key={d} value={String(d)}>
              {t('lastDays', { days: d })}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={initiativeId == null ? WHOLE_PROJECT : String(initiativeId)}
        onValueChange={(v) =>
          onConfigChange({ initiativeId: v === WHOLE_PROJECT ? null : Number(v) })
        }
      >
        <SelectTrigger size="sm" className="w-[180px]">
          <SelectValue placeholder={t('burnup.wholeProject')} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={WHOLE_PROJECT}>{t('burnup.wholeProject')}</SelectItem>
          {(initiatives ?? []).map((i) => (
            <SelectItem key={i.id} value={String(i.id)}>
              {i.title}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {features.milestones && (
        <Select
          value={milestoneId == null ? WHOLE_PROJECT : String(milestoneId)}
          onValueChange={(v) =>
            onConfigChange({ milestoneId: v === WHOLE_PROJECT ? null : Number(v) })
          }
        >
          <SelectTrigger size="sm" className="w-[180px]">
            <SelectValue placeholder={t('burnup.anyMilestone')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={WHOLE_PROJECT}>{t('burnup.anyMilestone')}</SelectItem>
            {(milestones ?? []).map((m) => (
              <SelectItem key={m.id} value={String(m.id)}>
                {m.title}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {features.modules && (
        <Select
          value={moduleId == null ? WHOLE_PROJECT : String(moduleId)}
          onValueChange={(v) =>
            onConfigChange({ moduleId: v === WHOLE_PROJECT ? null : Number(v) })
          }
        >
          <SelectTrigger size="sm" className="w-[180px]">
            <SelectValue placeholder={t('burnup.anyModule')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={WHOLE_PROJECT}>{t('burnup.anyModule')}</SelectItem>
            {(modules ?? []).map((m) => (
              <SelectItem key={m.id} value={String(m.id)}>
                {m.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <Select
        value={String(forecastWeeks)}
        onValueChange={(v) => onConfigChange({ forecastWeeks: Number(v) })}
      >
        <SelectTrigger size="sm" className="w-[170px]">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {FORECAST_OPTIONS.map((w) => (
            <SelectItem key={w} value={String(w)}>
              {t('burnup.forecastWeeks', { weeks: w })}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={forecast}
        onValueChange={(v) => onConfigChange({ forecast: v as WidgetConfig['forecast'] })}
      >
        <SelectTrigger size="sm" className="w-[150px]">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {FORECAST_SHAPES.map((shape) => (
            <SelectItem key={shape} value={shape}>
              {t(`burnup.forecastShape.${shape}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
