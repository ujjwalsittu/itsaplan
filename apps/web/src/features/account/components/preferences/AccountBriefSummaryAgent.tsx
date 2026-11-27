'use client';

import { useTranslations } from 'next-intl';
import { useSummaryAgents } from '../../hooks/useSummaryAgents';
import AccountPreferenceSelect from './AccountPreferenceSelect';

const OFF = 'off';

// Off, or the internal agent that writes the Brief summary.
export default function AccountBriefSummaryAgent({
  value,
  onChange,
  disabled,
}: {
  value: number | null;
  onChange: (agentId: number | null) => void;
  disabled: boolean;
}) {
  const t = useTranslations('account.preferences');
  const agents = useSummaryAgents();
  const options = [
    { value: OFF, label: t('briefSummaryOff') },
    ...agents.map((agent) => ({ value: String(agent.id), label: agent.name })),
  ];
  // A saved agent the user can no longer list still shows as selected.
  if (value != null && !agents.some((agent) => agent.id === value)) {
    options.push({ value: String(value), label: `#${value}` });
  }
  return (
    <AccountPreferenceSelect
      value={value == null ? OFF : String(value)}
      options={options}
      onChange={(next) => onChange(next === OFF ? null : Number(next))}
      disabled={disabled}
    />
  );
}
