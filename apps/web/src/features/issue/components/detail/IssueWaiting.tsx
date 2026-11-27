import { useState } from 'react';
import { Hourglass } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ProjectDetail } from '@/lib/api/endpoints/projects';
import type { Waiting } from '@/lib/api/endpoints/supervision';
import Avatar from '@/components/common/Avatar';
import { Pill } from '@/components/common/fields/Pill';
import ReadOnlyPill from '@/components/common/fields/ReadOnlyPill';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { formatDurationShort } from '@/utils/dates';
import IssueWaitingForm from './IssueWaitingForm';

// Who or what the issue is waiting on. Editors set, replace or clear it from the
// popover; readers see the value and how long it has lasted.
export default function IssueWaiting({
  project,
  issueId,
  waiting,
  readOnly,
}: {
  project: ProjectDetail;
  issueId: number;
  waiting: Waiting | null;
  readOnly: boolean;
}) {
  const t = useTranslations('supervision.waiting');
  const [open, setOpen] = useState(false);
  const person = project.assignees.find((a) => a.userId === waiting?.waitingOnUserId);
  const name = waiting?.waitingOnName ?? waiting?.waitingOnText;

  const pill = (
    <Pill active={!!waiting} title={waiting?.note || undefined}>
      {person && waiting?.waitingOnName ? (
        <Avatar name={waiting.waitingOnName} image={person.image} className="size-4 text-[8px]" />
      ) : (
        <Hourglass />
      )}
      <span className="truncate" dir="auto">
        {name ?? t('none')}
      </span>
    </Pill>
  );

  const details = waiting && (
    <p className="mt-1 text-xs text-muted-foreground">
      {t('since', { duration: formatDurationShort(waiting.since) })}
      {waiting.note && <span dir="auto"> · {waiting.note}</span>}
    </p>
  );

  if (readOnly) {
    return (
      <>
        <ReadOnlyPill>{pill}</ReadOnlyPill>
        {details}
      </>
    );
  }

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>{pill}</PopoverTrigger>
        <PopoverContent className="w-72" align="start">
          <IssueWaitingForm
            project={project}
            issueId={issueId}
            waiting={waiting}
            onDone={() => setOpen(false)}
          />
        </PopoverContent>
      </Popover>
      {details}
    </>
  );
}
