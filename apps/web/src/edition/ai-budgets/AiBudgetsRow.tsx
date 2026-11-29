'use client';

import { Pencil, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { formatCost } from '@/features/agent-analytics/utils/format';
import RowAction from '@/components/common/RowAction';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { AiBudget } from './aiBudgets.service';

// The track runs on to 160% of the limit, so a spend over it still shows how far over.
const TRACK = 1.6;
const LIMIT_AT = `${100 / TRACK}%`;

export const AI_BUDGETS_ROW_GRID =
  'grid grid-cols-[minmax(12rem,20rem)_minmax(12rem,1fr)_12rem_4.5rem] items-center gap-4 px-2';

export default function AiBudgetsRow({
  budget,
  onEdit,
  onDelete,
}: {
  budget: AiBudget;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const t = useTranslations('edition.aiBudgets');
  const tCommon = useTranslations('common');
  const ratio = Math.min(budget.spent / budget.monthlyLimitUsd, TRACK) / TRACK;

  return (
    <div data-budget={budget.id} className={cn(AI_BUDGETS_ROW_GRID, 'border-b py-2.5')}>
      <div className="min-w-0 space-y-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-medium" dir="auto">
            {budget.name}
          </span>
          {budget.usedUp && (
            <Badge variant="destructive" className="shrink-0">
              {t('usedUp')}
            </Badge>
          )}
        </div>
        <p className="text-xs text-muted-foreground">{t(`scopes.${budget.scope}`)}</p>
      </div>
      <div dir="ltr" className="relative h-[22px]">
        <div className="absolute inset-x-0 inset-y-[7px] rounded-full bg-muted" />
        <div
          className={cn(
            'absolute inset-y-[7px] left-0 rounded-full',
            budget.usedUp ? 'bg-destructive' : 'bg-primary/80',
          )}
          style={{ width: `${ratio * 100}%` }}
        />
        <div
          className="absolute inset-y-0.5 -ml-px w-0.5 rounded-full bg-destructive/50"
          style={{ left: LIMIT_AT }}
        />
      </div>
      <span className="text-end text-sm tabular-nums">
        {t('spentOf', {
          spent: formatCost(budget.spent),
          limit: formatCost(budget.monthlyLimitUsd),
        })}
      </span>
      <div className="flex justify-end">
        <RowAction icon={Pencil} label={tCommon('edit')} onClick={onEdit} />
        <RowAction icon={Trash2} label={tCommon('delete')} destructive onClick={onDelete} />
      </div>
    </div>
  );
}
