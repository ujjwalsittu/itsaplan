import { useTranslations } from 'next-intl';
import { useShell } from '@/context/shellContext';
import Avatar from '@/components/common/Avatar';

// The module lead's avatar with their name, or a plain "no lead".
export default function ModuleLead({ userId }: { userId: string | null }) {
  const t = useTranslations('modules');
  const { project } = useShell();
  const lead = project?.assignees.find((a) => a.kind === 'member' && a.userId === userId);
  if (!lead) return <span className="text-xs text-muted-foreground">{t('noLead')}</span>;

  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      <Avatar name={lead.name} image={lead.image} className="size-4 text-[8px]" />
      <span dir="auto" className="truncate">
        {lead.name}
      </span>
    </span>
  );
}
