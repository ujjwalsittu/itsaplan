import { CircleX, GitPullRequestClosed } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { BoardIssue } from '@/lib/api/endpoints/issues';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

// Marks an issue whose open pull request has failing checks or a change request.
export function IssueDevelopmentFlagIcons({
  issue,
}: {
  issue: Pick<BoardIssue, 'checksFailing' | 'changesRequested'>;
}) {
  const t = useTranslations('workItems');
  const flags = [
    issue.checksFailing && { key: 'checksFailing', Icon: CircleX, label: t('checksFailing') },
    issue.changesRequested && {
      key: 'changesRequested',
      Icon: GitPullRequestClosed,
      label: t('changesRequested'),
    },
  ].filter((flag) => !!flag);
  return flags.map(({ key, Icon, label }) => (
    <Tooltip key={key}>
      <TooltipTrigger asChild>
        <span className="inline-flex shrink-0 text-red-600 dark:text-red-400" aria-label={label}>
          <Icon className="size-3" />
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  ));
}
