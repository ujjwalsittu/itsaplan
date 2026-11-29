'use client';

import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import AiBudgetsRow, { AI_BUDGETS_ROW_GRID } from './AiBudgetsRow';
import type { AiBudget } from './aiBudgets.service';

export default function AiBudgetsList({
  budgets,
  onAdd,
  onEdit,
  onDelete,
}: {
  budgets: AiBudget[];
  onAdd: () => void;
  onEdit: (budget: AiBudget) => void;
  onDelete: (budget: AiBudget) => void;
}) {
  const t = useTranslations('sections.previews.agentBudgets');
  const tBudgets = useTranslations('edition.aiBudgets');

  return (
    <section className="flex flex-col gap-4">
      <header className="flex items-center justify-between gap-4">
        <h2 className="text-base font-semibold">{t('list')}</h2>
        <Button size="sm" onClick={onAdd}>
          <Plus />
          {tBudgets('add')}
        </Button>
      </header>
      <p className="text-xs text-muted-foreground">{tBudgets('note')}</p>
      {budgets.length === 0 ? (
        <p className="text-sm text-muted-foreground">{tBudgets('empty')}</p>
      ) : (
        <div className="overflow-x-auto">
          <div className="min-w-[46rem]">
            <div className={cn(AI_BUDGETS_ROW_GRID, 'border-b pb-2 text-xs text-muted-foreground')}>
              <span>{t('columns.budget')}</span>
              <span />
              <span className="text-end">{t('columns.spent')}</span>
              <span />
            </div>
            {budgets.map((budget) => (
              <AiBudgetsRow
                key={budget.id}
                budget={budget}
                onEdit={() => onEdit(budget)}
                onDelete={() => onDelete(budget)}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
