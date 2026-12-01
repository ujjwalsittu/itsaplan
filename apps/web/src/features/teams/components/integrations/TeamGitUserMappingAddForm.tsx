import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import type { GitUserMappingMember } from '@/lib/api/endpoints/git';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import TeamGitUserMappingMemberSelect from './TeamGitUserMappingMemberSelect';

export default function TeamGitUserMappingAddForm({
  members,
  disabled,
  onAdd,
}: {
  members: GitUserMappingMember[];
  disabled?: boolean;
  onAdd: (providerLogin: string, userId: string) => Promise<void>;
}) {
  const t = useTranslations('settings.git');
  const [login, setLogin] = useState('');
  const [userId, setUserId] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!login.trim() || !userId) return;
    try {
      await onAdd(login.trim(), userId);
    } catch {
      return;
    }
    setLogin('');
    setUserId(null);
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="flex items-center gap-3">
      <Input
        dir="ltr"
        className="flex-1"
        value={login}
        placeholder={t('userMappingLogin')}
        aria-label={t('userMappingLogin')}
        onChange={(event) => setLogin(event.target.value)}
      />
      <TeamGitUserMappingMemberSelect
        login={login}
        members={members}
        value={userId}
        disabled={disabled}
        onChange={setUserId}
      />
      <Button type="submit" size="sm" disabled={disabled || !login.trim() || !userId}>
        {t('userMappingAdd')}
      </Button>
    </form>
  );
}
