import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import type { ProjectDetail } from '@/lib/api/endpoints/projects';
import type { Decision } from '@/lib/api/endpoints/supervision';
import { Button } from '@/components/ui/button';
import { useWithdrawDecision } from '@/services/supervision.service';
import { canAnswerDecision, canWithdrawDecision } from '../../utils/decisions';
import DecisionAnswer from '@/components/common/decisions/DecisionAnswer';
import { formatDurationShort } from '@/utils/dates';

// One decision: the question, who was asked, its state and the answer. The asked
// person answers an open one; the asker or the asked person can withdraw it.
export default function IssueDecisionItem({
  project,
  issueId,
  decision,
  userId,
}: {
  project: ProjectDetail;
  issueId: number;
  decision: Decision;
  userId: string | null;
}) {
  const t = useTranslations('supervision.decisions');
  const withdraw = useWithdrawDecision(issueId);
  const nameOf = (id: string | null) =>
    project.assignees.find((a) => a.userId === id)?.name ?? t('someone');

  return (
    <div className="rounded-md border p-3">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 text-sm whitespace-pre-wrap" dir="auto">
          {decision.question}
        </p>
        <span className="shrink-0 rounded bg-secondary px-1.5 py-0.5 text-[11px] font-medium text-secondary-foreground">
          {t(`status.${decision.status}`)}
        </span>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        {t('askedOf', { name: nameOf(decision.askedUserId) })}
      </p>
      {decision.status === 'answered' && (
        <p className="mt-2 text-sm" dir="auto">
          <span className="text-muted-foreground">{t('answer')}: </span>
          {decision.answer}
          {decision.answeredAt && (
            <span className="block text-xs text-muted-foreground">
              {t('answeredBy', {
                name: nameOf(decision.answeredByUserId),
                duration: formatDurationShort(decision.answeredAt),
              })}
            </span>
          )}
        </p>
      )}
      {canAnswerDecision(decision, userId) && (
        <DecisionAnswer issueId={issueId} decision={decision} />
      )}
      {canWithdrawDecision(decision, userId) && (
        <Button
          variant="ghost"
          size="sm"
          className="mt-2 h-7"
          disabled={withdraw.isPending}
          onClick={() =>
            withdraw.mutate(decision.id, { onSuccess: () => toast.success(t('withdrawn')) })
          }
        >
          {t('withdraw')}
        </Button>
      )}
    </div>
  );
}
