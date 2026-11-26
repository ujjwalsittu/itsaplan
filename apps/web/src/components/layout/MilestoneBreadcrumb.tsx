'use client';

import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { milestonesPath } from '@/utils/paths';
import { useMilestoneQuery } from '@/services/milestones.service';

// The header title on a milestone page: Milestones › milestone title. Renaming
// happens in the edit dialog, so the title here is plain text.
export default function MilestoneBreadcrumb({
  projectKey,
  milestoneId,
}: {
  projectKey: string | null;
  milestoneId: number;
}) {
  const t = useTranslations('nav');
  const title = useMilestoneQuery(milestoneId).data?.title;

  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <Link
        href={projectKey ? milestonesPath(projectKey) : '/'}
        className="truncate text-muted-foreground hover:text-foreground"
      >
        {t('milestones')}
      </Link>
      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
      <span dir="auto" className="truncate font-medium">
        {title ?? '…'}
      </span>
    </span>
  );
}
