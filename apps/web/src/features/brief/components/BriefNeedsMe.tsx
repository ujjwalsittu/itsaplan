import { useTranslations } from 'next-intl';
import type { Brief } from '@/lib/api/endpoints/supervision';
import { useMyDecisionsQuery } from '@/services/supervision.service';
import BriefColumn from './BriefColumn';
import BriefNeedsMeRow from './BriefNeedsMeRow';

export default function BriefNeedsMe({ rows }: { rows: Brief['needsMe'] }) {
  const t = useTranslations('brief');
  const decisions = useMyDecisionsQuery().data ?? [];
  return (
    <BriefColumn title={t('needsMe')} count={rows.length} empty={t('needsMeEmpty')}>
      {rows.map((row) => (
        <BriefNeedsMeRow
          key={row.issue.id}
          row={row}
          decision={decisions.find((d) => d.id === row.decisionId)}
        />
      ))}
    </BriefColumn>
  );
}
