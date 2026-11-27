import { useTranslations } from 'next-intl';
import type { BlockedRow } from '@/lib/api/endpoints/supervision';
import { formatDurationShort } from '@/utils/dates';
import BriefIssueLink from './BriefIssueLink';

// A blocked item with each reason and how long it has held. A blocker the reader
// cannot see is named only as a private issue.
export default function BriefBlockedRow({ row }: { row: BlockedRow }) {
  const t = useTranslations('brief');
  return (
    <div className="rounded-md border p-3">
      <BriefIssueLink issue={row.issue} />
      <ul className="mt-1.5 space-y-1">
        {row.reasons.map((reason) => (
          <li
            key={`${reason.kind}-${reason.since}-${reason.detail}`}
            className="text-xs text-muted-foreground"
          >
            <span className="font-medium text-foreground">{t(`blockedKind.${reason.kind}`)}</span>{' '}
            <span dir="auto">{reason.hidden ? t('privateIssue') : reason.detail}</span>
            {' · '}
            {formatDurationShort(reason.since)}
          </li>
        ))}
      </ul>
    </div>
  );
}
