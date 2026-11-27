import { useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import type { ProjectDetail } from '@/lib/api/endpoints/projects';
import AssigneeSelect from '@/components/common/fields/AssigneeSelect';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useAskDecision } from '@/services/supervision.service';
import { DECISION_MAX_OPTIONS, cleanOptions } from '../../utils/decisions';

// Asks a project member for a decision: a question and, optionally, up to ten
// answers to pick from. The member picker lists people only, never agents.
export default function IssueDecisionAskForm({
  project,
  issueId,
  onClose,
}: {
  project: ProjectDetail;
  issueId: number;
  onClose: () => void;
}) {
  const t = useTranslations('supervision.decisions');
  const tCommon = useTranslations('common');
  const [askedUserId, setAskedUserId] = useState<string | null>(null);
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState<{ id: number; text: string }[]>([]);
  const nextId = useRef(0);
  const ask = useAskDecision(issueId);
  const valid = askedUserId != null && question.trim() !== '';

  const setOption = (index: number, value: string) =>
    setOptions(options.map((o, i) => (i === index ? { ...o, text: value } : o)));

  return (
    <form
      className="flex flex-col gap-3 rounded-md border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!askedUserId) return;
        ask.mutate(
          {
            askedUserId,
            question: question.trim(),
            options: cleanOptions(options.map((o) => o.text)),
          },
          {
            onSuccess: () => {
              toast.success(t('asked'));
              onClose();
            },
          },
        );
      }}
    >
      <AssigneeSelect
        assignees={project.assignees}
        value={askedUserId}
        onChange={setAskedUserId}
        placeholder={t('pickPerson')}
      />
      <Textarea
        value={question}
        maxLength={2000}
        dir="auto"
        rows={2}
        placeholder={t('questionPlaceholder')}
        aria-label={t('question')}
        onChange={(e) => setQuestion(e.target.value)}
      />
      {options.map((option, index) => (
        <div key={option.id} className="flex items-center gap-1.5">
          <Input
            value={option.text}
            maxLength={255}
            dir="auto"
            placeholder={t('optionPlaceholder')}
            aria-label={t('option', { number: index + 1 })}
            onChange={(e) => setOption(index, e.target.value)}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t('removeOption')}
            onClick={() => setOptions(options.filter((_, i) => i !== index))}
          >
            <X className="size-4" />
          </Button>
        </div>
      ))}
      <div className="flex items-center justify-between gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={options.length >= DECISION_MAX_OPTIONS}
          onClick={() => setOptions([...options, { id: nextId.current++, text: '' }])}
        >
          <Plus className="size-4" /> {t('addOption')}
        </Button>
        <div className="flex gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            {tCommon('cancel')}
          </Button>
          <Button type="submit" size="sm" disabled={!valid || ask.isPending}>
            {t('askSubmit')}
          </Button>
        </div>
      </div>
    </form>
  );
}
