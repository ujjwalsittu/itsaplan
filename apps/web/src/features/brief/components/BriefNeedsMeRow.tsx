import { useTranslations } from 'next-intl';
import type { Brief, Decision } from '@/lib/api/endpoints/supervision';
import { Badge } from '@/components/ui/badge';
import DecisionAnswer from '@/components/common/decisions/DecisionAnswer';
import BriefDueBadge from './BriefDueBadge';
import BriefIssueLink from './BriefIssueLink';

// One item that needs the reader, with why. An open decision is answered here.
export default function BriefNeedsMeRow({
  row,
  decision,
}: {
  row: Brief['needsMe'][number];
  decision: Decision | undefined;
}) {
  const t = useTranslations('brief');
  return (
    <div className="rounded-md border p-3">
      <BriefIssueLink issue={row.issue} />
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <Badge variant={row.why === 'decision' ? 'default' : 'secondary'}>
          {t(`why.${row.why}`)}
        </Badge>
        <BriefDueBadge due={row.due} overdue={row.overdue} />
      </div>
      {decision?.status === 'open' && (
        <div className="mt-2">
          <p className="text-sm whitespace-pre-wrap" dir="auto">
            {decision.question}
          </p>
          <DecisionAnswer issueId={row.issue.id} decision={decision} />
        </div>
      )}
    </div>
  );
}
