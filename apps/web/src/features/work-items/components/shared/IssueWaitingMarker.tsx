import { Hourglass } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { BoardIssue } from '@/lib/api/endpoints/issues';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

// Marks an issue that waits on a person or a thing, on a board card and a list row.
export function IssueWaitingMarker({ waiting }: { waiting: BoardIssue['waiting'] }) {
  const t = useTranslations('workItems');
  const someone = useTranslations('supervision.decisions')('someone');
  if (!waiting) return null;
  const label = t('waitingOn', { who: waiting.name || waiting.text || someone });
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          dir="auto"
          className="inline-flex max-w-40 min-w-0 shrink items-center gap-1 text-[10px] text-muted-foreground"
        >
          <Hourglass className="size-3 shrink-0" />
          <span className="truncate">{label}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
