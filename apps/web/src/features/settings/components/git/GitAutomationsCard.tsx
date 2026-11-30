import { useTranslations } from 'next-intl';
import type { Column } from '@/lib/api/endpoints/columns';
import type { GitSettings, GitSettingsPatch } from '@/lib/api/endpoints/git';
import SettingsCard from '@/components/common/page/SettingsCard';
import SettingsSection from '@/components/common/page/SettingsSection';
import SettingsRow from '@/components/common/page/SettingsRow';
import { Switch } from '@/components/ui/switch';
import GitColumnSelect from './GitColumnSelect';

// The pull request automations: which state a linked issue moves to at each step of
// the pull request, from draft to the merge into the default branch.
export default function GitAutomationsCard({
  columns,
  settings,
  onChange,
}: {
  columns: Column[];
  settings: GitSettings;
  onChange: (patch: GitSettingsPatch) => void;
}) {
  const t = useTranslations('settings.git');
  const steps = [
    { key: 'onDraftColumnId', label: 'onDraft', hint: 'onDraftHint', none: 'onOpenNone' },
    { key: 'onOpenColumnId', label: 'onOpen', hint: 'onOpenHint', none: 'onOpenNone' },
    {
      key: 'onReviewRequestedColumnId',
      label: 'onReviewRequested',
      hint: 'onReviewRequestedHint',
      none: 'onOpenNone',
    },
    { key: 'onMergeColumnId', label: 'onMerge', hint: 'onMergeHint', none: 'onMergeNone' },
  ] as const;

  return (
    <SettingsSection title={t('automations')} description={t('automationsHint')}>
      <SettingsCard className="divide-y divide-border/60">
        <SettingsRow
          title={t('linkbackComments')}
          description={t('linkbackCommentsHint')}
          control={
            <Switch
              checked={settings.linkbackComments}
              onCheckedChange={(linkbackComments) => onChange({ linkbackComments })}
            />
          }
        />
        <SettingsRow
          title={t('closeKeywords')}
          description={t('closeKeywordsHint')}
          control={
            <Switch
              checked={settings.closeKeywords}
              onCheckedChange={(closeKeywords) => onChange({ closeKeywords })}
            />
          }
        />
        {steps.map((step) => (
          <SettingsRow
            key={step.key}
            title={t(step.label)}
            description={t(step.hint)}
            control={
              <GitColumnSelect
                columns={columns}
                value={settings[step.key]}
                noneLabel={t(step.none)}
                onChange={(id) => onChange({ [step.key]: id })}
              />
            }
          />
        ))}
      </SettingsCard>
    </SettingsSection>
  );
}
