import { useTranslations } from 'next-intl';
import type { Brief } from '@/lib/api/endpoints/supervision';
import { Badge } from '@/components/ui/badge';
import BriefColumn from './BriefColumn';
import BriefIssueLink from './BriefIssueLink';

export default function BriefDone({ groups }: { groups: Brief['done'] }) {
  const t = useTranslations('brief');
  const count = groups.reduce((sum, group) => sum + group.items.length, 0);
  return (
    <BriefColumn title={t('done')} count={count} empty={t('doneEmpty')}>
      {groups.map((group) => (
        <div key={group.projectId} className="rounded-md border p-3">
          <h3 className="mb-2 text-xs font-semibold text-muted-foreground" dir="ltr">
            {group.projectKey}
          </h3>
          <ul className="space-y-2">
            {group.items.map((item) => (
              <li key={item.issue.id}>
                <BriefIssueLink issue={item.issue} />
                {item.by && (
                  <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                    {t('by', { name: item.by.name })}
                    {item.by.isAgent && <Badge variant="outline">{t('agent')}</Badge>}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </BriefColumn>
  );
}
