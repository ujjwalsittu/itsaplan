import { useTranslations } from 'next-intl';
import type { GitUserMappingLogin, GitUserMappingMember } from '@/lib/api/endpoints/git';
import { Button } from '@/components/ui/button';
import TeamGitUserMappingMemberSelect from './TeamGitUserMappingMemberSelect';

export default function TeamGitUserMappingList({
  logins,
  members,
  disabled,
  onMap,
}: {
  logins: GitUserMappingLogin[];
  members: GitUserMappingMember[];
  disabled?: boolean;
  onMap: (providerLogin: string, userId: string | null) => void;
}) {
  const t = useTranslations('settings.git');
  if (logins.length === 0)
    return <p className="text-sm text-muted-foreground">{t('userMappingsEmpty')}</p>;
  const nameOf = (userId: string) => members.find((member) => member.userId === userId)?.name;
  return (
    <div className="divide-y rounded-md border">
      {logins.map((login) => {
        const suggested = login.userId ? undefined : login.suggestedUserId;
        return (
          <div key={login.providerLogin} className="flex items-center gap-3 px-4 py-2">
            <span dir="ltr" className="min-w-0 flex-1 truncate font-mono text-xs">
              {login.providerLogin}
            </span>
            {suggested && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={() => onMap(login.providerLogin, suggested)}
              >
                {t('userMappingUseSuggestion', { name: nameOf(suggested) ?? '' })}
              </Button>
            )}
            <TeamGitUserMappingMemberSelect
              login={login.providerLogin}
              members={members}
              value={login.userId}
              disabled={disabled}
              onChange={(userId) => onMap(login.providerLogin, userId)}
            />
          </div>
        );
      })}
    </div>
  );
}
