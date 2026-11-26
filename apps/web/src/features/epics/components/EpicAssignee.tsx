import { useTranslations } from 'next-intl';
import { useShell } from '@/context/shellContext';
import Avatar from '@/components/common/Avatar';

// The assignee's avatar with their name, or a plain "unassigned".
export default function EpicAssignee({ userId }: { userId: string | null }) {
  const t = useTranslations('epics');
  const { project } = useShell();
  const assignee = project?.assignees.find((a) => a.userId === userId);
  if (!assignee) return <span className="text-xs text-muted-foreground">{t('unassigned')}</span>;

  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      <Avatar name={assignee.name} image={assignee.image} className="size-4 text-[8px]" />
      <span dir="auto" className="truncate">
        {assignee.name}
      </span>
    </span>
  );
}
