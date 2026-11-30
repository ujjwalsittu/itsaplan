import { GitBranch } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { buildIssueBranchName } from '../../utils/issuePrompt';
import { writeClipboardText } from '../../utils/clipboard';

// Copies "<key>-<n>-<slug>" with no user prefix, so a branch made from it links the issue.
export default function IssueDevelopmentCopyBranchButton({
  identifier,
  issueTitle,
}: {
  identifier: string;
  issueTitle: string;
}) {
  const t = useTranslations('issue.actionsBar');

  async function copy() {
    await writeClipboardText(buildIssueBranchName({ identifier, title: issueTitle }));
    toast.success(t('branchCopied'));
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          className="text-muted-foreground hover:text-foreground"
          aria-label={t('copyBranch')}
          onClick={copy}
        >
          <GitBranch className="size-3.5" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{t('copyBranch')}</TooltipContent>
    </Tooltip>
  );
}
