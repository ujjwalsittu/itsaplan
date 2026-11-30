import { CircleX, GitPullRequestClosed } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { DevelopmentLink } from '@/lib/api/endpoints/git';
import { Badge } from '@/components/ui/badge';
import { developmentFlags } from '../../utils/developmentFlags';
import { issueDevelopmentBadgeClassName } from './issueDevelopmentBadgeStyles';

const FLAG_CLASS = 'border-red-500/25 bg-red-500/10 text-red-700 dark:text-red-300';

export default function IssueDevelopmentFlags({ links }: { links: DevelopmentLink[] }) {
  const t = useTranslations('issue.development');
  const { checksFailing, changesRequested } = developmentFlags(links);
  return (
    <>
      {checksFailing && (
        <Badge variant="outline" className={`${issueDevelopmentBadgeClassName} ${FLAG_CLASS}`}>
          <CircleX />
          {t('checksFailing')}
        </Badge>
      )}
      {changesRequested && (
        <Badge variant="outline" className={`${issueDevelopmentBadgeClassName} ${FLAG_CLASS}`}>
          <GitPullRequestClosed />
          {t('changesRequested')}
        </Badge>
      )}
    </>
  );
}
