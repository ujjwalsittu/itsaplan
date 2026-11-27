import { useTranslations } from 'next-intl';
import type { ProjectUpdate } from '@/lib/api/endpoints/supervision';
import MarkdownEditor from '@/components/common/editor/MarkdownEditor';
import ProjectHealthBadge from '@/components/common/ProjectHealthBadge';
import { formatDateTime } from '@/utils/dates';

export default function ProjectUpdateRow({ update }: { update: ProjectUpdate }) {
  const t = useTranslations('projectUpdates');
  return (
    <article className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <ProjectHealthBadge health={update.health} />
        <span className="font-medium text-foreground" dir="auto">
          {update.author?.name ?? t('unknownAuthor')}
        </span>
        <time dateTime={update.createdAt}>{formatDateTime(update.createdAt)}</time>
      </div>
      {update.body && (
        <div className="mt-2 text-sm" dir="auto">
          {/* Rendered like a comment: a person's note gets none of the agent answer's cards. */}
          <MarkdownEditor defaultValue={update.body} editable={false} />
        </div>
      )}
    </article>
  );
}
