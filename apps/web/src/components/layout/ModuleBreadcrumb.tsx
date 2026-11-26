'use client';

import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { modulesPath } from '@/utils/paths';
import { useModuleQuery } from '@/services/modules.service';

// The header title on a module page: Modules › module name. Renaming
// happens in the edit dialog, so the name here is plain text.
export default function ModuleBreadcrumb({
  projectKey,
  moduleId,
}: {
  projectKey: string | null;
  moduleId: number;
}) {
  const t = useTranslations('nav');
  const name = useModuleQuery(moduleId).data?.name;

  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <Link
        href={projectKey ? modulesPath(projectKey) : '/'}
        className="truncate text-muted-foreground hover:text-foreground"
      >
        {t('modules')}
      </Link>
      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
      <span dir="auto" className="truncate font-medium">
        {name ?? '…'}
      </span>
    </span>
  );
}
