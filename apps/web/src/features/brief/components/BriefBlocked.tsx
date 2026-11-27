import { useTranslations } from 'next-intl';
import type { BlockedRow } from '@/lib/api/endpoints/supervision';
import BriefBlockedRow from './BriefBlockedRow';
import BriefColumn from './BriefColumn';

export default function BriefBlocked({ rows }: { rows: BlockedRow[] }) {
  const t = useTranslations('brief');
  return (
    <BriefColumn title={t('blocked')} count={rows.length} empty={t('blockedEmpty')}>
      {rows.map((row) => (
        <BriefBlockedRow key={row.issue.id} row={row} />
      ))}
    </BriefColumn>
  );
}
