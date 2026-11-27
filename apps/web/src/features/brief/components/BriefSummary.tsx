import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { Brief } from '@/lib/api/endpoints/supervision';
import { useBriefSummaryQuery } from '@/services/supervision.service';
import { issueByIdPath } from '@/utils/paths';
import { linkifyIdentifiers } from '../utils/brief';

// The written summary, with each item it names linked. Nothing when there is none.
export default function BriefSummary({ brief }: { brief: Brief }) {
  const t = useTranslations('brief');
  const summary = useBriefSummaryQuery().data;
  if (!summary?.text) return null;

  const issues = new Map<string, number>();
  const add = (identifier: string, id: number) => issues.set(identifier, id);
  brief.needsMe.forEach((row) => add(row.issue.identifier, row.issue.id));
  brief.blocked.forEach((row) => add(row.issue.identifier, row.issue.id));
  brief.done.forEach((group) => group.items.forEach((i) => add(i.issue.identifier, i.issue.id)));

  return (
    <section className="mb-6 rounded-md bg-muted/50 p-4">
      <p className="text-sm leading-relaxed" dir="auto">
        {linkifyIdentifiers(summary.text, summary.itemIds).map((segment, index) => {
          if ('text' in segment) return segment.text;
          const id = issues.get(segment.identifier);
          return id == null ? (
            segment.identifier
          ) : (
            <Link key={index} href={issueByIdPath(id)} className="font-medium underline">
              {segment.identifier}
            </Link>
          );
        })}
      </p>
      {summary.teamName && (
        <p className="mt-2 text-xs text-muted-foreground">
          {t('summaryFrom', { team: summary.teamName })}
        </p>
      )}
    </section>
  );
}
