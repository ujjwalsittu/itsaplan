import { useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import type { Decision } from '@/lib/api/endpoints/supervision';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useAnswerDecision } from '@/services/supervision.service';
import { decisionAnswerMode } from '@/utils/decisions';

// The answer controls of the asked person: one button per option, or a text box
// when the question has none.
export default function DecisionAnswer({
  issueId,
  decision,
}: {
  issueId: number;
  decision: Decision;
}) {
  const t = useTranslations('supervision.decisions');
  const [text, setText] = useState('');
  const answer = useAnswerDecision(issueId);
  const send = (value: string) =>
    answer.mutate(
      { id: decision.id, answer: value },
      { onSuccess: () => toast.success(t('answered')) },
    );

  if (decisionAnswerMode(decision.options) === 'options') {
    return (
      <div className="mt-2 flex flex-wrap gap-1.5">
        {decision.options.map((option) => (
          <Button
            key={option}
            variant="outline"
            size="sm"
            disabled={answer.isPending}
            onClick={() => send(option)}
          >
            {option}
          </Button>
        ))}
      </div>
    );
  }

  return (
    <form
      className="mt-2 flex flex-col items-start gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        send(text.trim());
      }}
    >
      <Textarea
        value={text}
        maxLength={5000}
        dir="auto"
        rows={2}
        placeholder={t('answerPlaceholder')}
        aria-label={t('answer')}
        onChange={(e) => setText(e.target.value)}
      />
      <Button type="submit" size="sm" disabled={text.trim() === '' || answer.isPending}>
        {t('send')}
      </Button>
    </form>
  );
}
