import { useTranslations } from 'next-intl';
import SettingsRow from '@/components/common/page/SettingsRow';
import { Switch } from '@/components/ui/switch';

// Whether a new board issue opens an issue in the repository.
export default function GitCreateIssuesRow({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const t = useTranslations('settings.git');
  return (
    <SettingsRow
      title={t('createIssues')}
      description={t('createIssuesHint')}
      control={<Switch checked={checked} onCheckedChange={onChange} />}
    />
  );
}
