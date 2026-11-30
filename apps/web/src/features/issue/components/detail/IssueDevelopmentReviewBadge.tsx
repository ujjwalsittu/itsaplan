import { CircleCheck, GitPullRequestClosed, MessageSquare, Undo2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReviewState } from '@/lib/api/endpoints/git';
import { Badge } from '@/components/ui/badge';
import { issueDevelopmentBadgeClassName } from './issueDevelopmentBadgeStyles';

const iconByState = {
  approved: CircleCheck,
  changes_requested: GitPullRequestClosed,
  commented: MessageSquare,
  dismissed: Undo2,
} satisfies Record<ReviewState, typeof CircleCheck>;

const classNameByState = {
  approved: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  changes_requested: 'border-red-500/25 bg-red-500/10 text-red-700 dark:text-red-300',
  commented: 'border-border/70 bg-muted/50 text-muted-foreground',
  dismissed: 'border-border/70 bg-muted/50 text-muted-foreground',
} satisfies Record<ReviewState, string>;

export default function IssueDevelopmentReviewBadge({ state }: { state: ReviewState }) {
  const t = useTranslations('issue.development');
  const Icon = iconByState[state];
  return (
    <Badge
      variant="outline"
      className={`${issueDevelopmentBadgeClassName} ${classNameByState[state]}`}
    >
      <Icon />
      {t(`review.${state}`)}
    </Badge>
  );
}
