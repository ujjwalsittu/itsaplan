'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { Notification } from '@/lib/api/endpoints/notifications';
import MarkdownEditor from '@/components/common/editor/MarkdownEditor';
import ProjectHealthBadge from '@/components/common/ProjectHealthBadge';
import { useProjectUpdatesQuery } from '@/services/supervision.service';
import { formatDateTime } from '@/utils/dates';
import { updatesPath } from '@/utils/paths';

// The update a 'project_update' notification announces. It reads the project's updates,
// so an edit shows here. One not in the loaded list links to the Updates page.
export default function InboxProjectUpdate({
  projectKey,
  notification: n,
}: {
  projectKey: string;
  notification: Notification;
}) {
  const t = useTranslations('projectUpdates');
  const update = useProjectUpdatesQuery(projectKey).data?.find((u) => u.id === n.projectUpdateId);
  if (!update)
    return (
      <p className="px-4 py-4 text-sm text-muted-foreground sm:px-6 xl:px-10">
        <Link href={updatesPath(projectKey)} className="underline">
          {t('openOnUpdatesPage')}
        </Link>
      </p>
    );
  return (
    <article className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-6 xl:px-10">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <ProjectHealthBadge health={update.health} />
        <span className="font-medium text-foreground" dir="auto">
          {update.author?.name ?? t('unknownAuthor')}
        </span>
        <time dateTime={update.createdAt}>{formatDateTime(update.createdAt)}</time>
      </div>
      {update.body && (
        <div className="mt-3 text-sm" dir="auto">
          <MarkdownEditor key={update.body} defaultValue={update.body} editable={false} />
        </div>
      )}
    </article>
  );
}
