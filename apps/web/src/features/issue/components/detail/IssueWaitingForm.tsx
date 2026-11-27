import { useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import type { ProjectDetail } from '@/lib/api/endpoints/projects';
import type { Waiting } from '@/lib/api/endpoints/supervision';
import AssigneeSelect from '@/components/common/fields/AssigneeSelect';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useClearWaiting, useSetWaiting } from '@/services/supervision.service';

// The editor of the waiting-on value: a project member or free text, and a note.
// A member and a text are alternatives, so picking one clears the other.
export default function IssueWaitingForm({
  project,
  issueId,
  waiting,
  onDone,
}: {
  project: ProjectDetail;
  issueId: number;
  waiting: Waiting | null;
  onDone: () => void;
}) {
  const t = useTranslations('supervision.waiting');
  const tCommon = useTranslations('common');
  const [userId, setUserId] = useState(waiting?.waitingOnUserId ?? null);
  const [text, setText] = useState(waiting?.waitingOnText ?? '');
  const [note, setNote] = useState(waiting?.note ?? '');
  const set = useSetWaiting(issueId);
  const clear = useClearWaiting(issueId);
  const valid = userId != null || text.trim() !== '';

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        set.mutate(
          { waitingOnUserId: userId, waitingOnText: userId ? '' : text.trim(), note: note.trim() },
          {
            onSuccess: () => {
              toast.success(t('saved'));
              onDone();
            },
          },
        );
      }}
    >
      <div className="flex flex-col gap-1.5">
        <span className="text-xs text-muted-foreground">{t('person')}</span>
        <AssigneeSelect
          assignees={project.assignees}
          value={userId}
          onChange={(id) => {
            setUserId(id);
            if (id) setText('');
          }}
          placeholder={t('pickPerson')}
        />
      </div>
      <Input
        value={text}
        maxLength={255}
        dir="auto"
        placeholder={t('textPlaceholder')}
        aria-label={t('text')}
        onChange={(e) => {
          setText(e.target.value);
          if (e.target.value) setUserId(null);
        }}
      />
      <Textarea
        value={note}
        maxLength={2000}
        dir="auto"
        rows={2}
        placeholder={t('notePlaceholder')}
        aria-label={t('note')}
        onChange={(e) => setNote(e.target.value)}
      />
      <div className="flex items-center justify-between gap-2">
        {waiting ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={clear.isPending}
            onClick={() =>
              clear.mutate(undefined, {
                onSuccess: () => {
                  toast.success(t('cleared'));
                  onDone();
                },
              })
            }
          >
            {t('clear')}
          </Button>
        ) : (
          <span />
        )}
        <Button type="submit" size="sm" disabled={!valid || set.isPending}>
          {tCommon('save')}
        </Button>
      </div>
    </form>
  );
}
