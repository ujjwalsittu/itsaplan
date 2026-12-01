import { useTranslations } from 'next-intl';
import type { GitUserMappingMember } from '@/lib/api/endpoints/git';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const NONE = '__none__';

export default function TeamGitUserMappingMemberSelect({
  login,
  members,
  value,
  disabled,
  onChange,
}: {
  login: string;
  members: GitUserMappingMember[];
  value: string | null;
  disabled?: boolean;
  onChange: (userId: string | null) => void;
}) {
  const t = useTranslations('settings.git');
  return (
    <Select
      value={value ?? NONE}
      disabled={disabled}
      onValueChange={(next) => onChange(next === NONE ? null : next)}
    >
      <SelectTrigger size="sm" className="w-48" aria-label={t('userMappingMember', { login })}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>{t('userMappingNone')}</SelectItem>
        {members.map((member) => (
          <SelectItem key={member.userId} value={member.userId}>
            {member.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
