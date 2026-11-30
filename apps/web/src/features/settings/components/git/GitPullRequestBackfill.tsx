import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import SettingsRow from '@/components/common/page/SettingsRow';
import { Button } from '@/components/ui/button';
import { useBackfillGitRepositoryPullRequests } from '../../services/settings.service';

export default function GitPullRequestBackfill({
  projectKey,
  repositoryId,
}: {
  projectKey: string;
  repositoryId: number;
}) {
  const t = useTranslations('settings.git');
  const backfill = useBackfillGitRepositoryPullRequests(projectKey, repositoryId);

  async function run() {
    const result = await backfill.mutateAsync();
    toast.success(
      t('pullRequestsLinked', { linked: result.linked, pullRequests: result.pullRequests }),
    );
  }

  return (
    <SettingsRow
      title={t('linkPullRequests')}
      description={t('linkPullRequestsHint')}
      control={
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={backfill.isPending}
          onClick={() => void run()}
        >
          {t('linkPullRequestsAction')}
        </Button>
      }
    />
  );
}
