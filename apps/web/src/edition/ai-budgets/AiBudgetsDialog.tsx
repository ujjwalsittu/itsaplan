'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import Modal from '@/components/common/overlay/Modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import AiBudgetsTargetFields, { type AiBudgetTarget } from './AiBudgetsTargetFields';
import { budgetedTargets } from './aiBudgetTargets';
import {
  type AiBudget,
  type AiBudgetInput,
  type AiBudgetScope,
  useCreateAiBudget,
  useUpdateAiBudget,
} from './aiBudgets.service';

const MIN_LIMIT = 0.01;
const MAX_LIMIT = 1_000_000;

function limitOf(text: string): number | null {
  const value = Number(text);
  return text.trim() !== '' && Number.isFinite(value) && value >= MIN_LIMIT && value <= MAX_LIMIT
    ? value
    : null;
}

function inputOf(target: AiBudgetTarget, monthlyLimitUsd: number): AiBudgetInput | null {
  if (target.scope === 'workspace') return { scope: 'workspace', monthlyLimitUsd };
  if (!target.teamId) return null;
  if (target.scope === 'team')
    return { scope: 'team', teamId: Number(target.teamId), monthlyLimitUsd };
  if (!target.agentId) return null;
  return { scope: 'agent', agentId: Number(target.agentId), monthlyLimitUsd };
}

// Adds a budget, or changes the limit of one: what a budget covers is fixed once made.
export default function AiBudgetsDialog({
  workspaceId,
  budget,
  budgets,
  onClose,
}: {
  workspaceId: number;
  budget: AiBudget | null;
  budgets: AiBudget[];
  onClose: () => void;
}) {
  const t = useTranslations('edition.aiBudgets.dialog');
  const tCommon = useTranslations('common');
  const budgeted = budgetedTargets(budgets);
  const scopes: AiBudgetScope[] = budgeted.workspace
    ? ['team', 'agent']
    : ['workspace', 'team', 'agent'];
  const [target, setTarget] = useState<AiBudgetTarget>({
    scope: scopes[0],
    teamId: '',
    agentId: '',
  });
  const [text, setText] = useState(budget ? String(budget.monthlyLimitUsd) : '');
  const create = useCreateAiBudget(workspaceId);
  const update = useUpdateAiBudget(workspaceId);
  const busy = create.isPending || update.isPending;
  const limit = limitOf(text);
  const input = limit == null ? null : inputOf(target, limit);
  const valid = budget ? limit != null : input != null;

  async function submit() {
    if (!valid) return;
    if (budget) {
      await update.mutateAsync({ budgetId: budget.id, monthlyLimitUsd: limit! });
      toast.success(t('saved'));
    } else {
      await create.mutateAsync(input!);
      toast.success(t('added'));
    }
    onClose();
  }

  return (
    <Modal title={budget ? t('editTitle') : t('addTitle')} crumb={budget?.name} onClose={onClose}>
      <form
        className="space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {!budget && (
          <AiBudgetsTargetFields
            workspaceId={workspaceId}
            scopes={scopes}
            budgeted={budgeted}
            value={target}
            onChange={setTarget}
          />
        )}
        <div className="space-y-1.5">
          <Label htmlFor="ai-budget-limit">{t('limit')}</Label>
          <Input
            id="ai-budget-limit"
            type="number"
            inputMode="decimal"
            min={MIN_LIMIT}
            max={MAX_LIMIT}
            step="0.01"
            required
            autoFocus={budget != null}
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="0.00"
            aria-invalid={(text !== '' && limit == null) || undefined}
          />
          <p className="text-xs text-muted-foreground">{t('limitHint')}</p>
        </div>
        <div className="flex justify-end gap-2 border-t border-border/50 pt-4">
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
            {tCommon('cancel')}
          </Button>
          <Button type="submit" disabled={!valid || busy}>
            {busy ? tCommon('saving') : budget ? tCommon('save') : tCommon('add')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
