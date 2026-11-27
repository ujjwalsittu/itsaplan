import Link from 'next/link';
import type { SupervisionIssueRef } from '@/lib/api/endpoints/supervision';
import { issueByIdPath } from '@/utils/paths';

export default function BriefIssueLink({ issue }: { issue: SupervisionIssueRef }) {
  return (
    <Link
      href={issueByIdPath(issue.id)}
      className="flex min-w-0 items-baseline gap-2 hover:underline"
    >
      <span className="shrink-0 text-xs text-muted-foreground" dir="ltr">
        {issue.identifier}
      </span>
      <span className="truncate text-sm font-medium" dir="auto">
        {issue.title}
      </span>
    </Link>
  );
}
