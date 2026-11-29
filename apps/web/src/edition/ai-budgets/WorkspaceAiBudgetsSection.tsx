'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import SectionPageView from '@/components/common/page/SectionPageView';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import AiBudgetsDeleteDialog from './AiBudgetsDeleteDialog';
import AiBudgetsDialog from './AiBudgetsDialog';
import AiBudgetsList from './AiBudgetsList';
import AiBudgetsSummary from './AiBudgetsSummary';
import { monthLabel, recentMonths } from './aiBudgetMonths';
import { type AiBudget, useWorkspaceAiBudgetsQuery } from './aiBudgets.service';

// Monthly limits on what the internal agents of a workspace spend on models, for its owner
// and admins. `editing` is null for a new budget.
export default function WorkspaceAiBudgetsSection({ workspaceId }: { workspaceId: number }) {
  const t = useTranslations('sections.previews.agentBudgets');
  const tBudgets = useTranslations('edition.aiBudgets');
  const months = recentMonths();
  const [month, setMonth] = useState(months[0]);
  const { data } = useWorkspaceAiBudgetsQuery(workspaceId, month);
  const [editing, setEditing] = useState<AiBudget | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<AiBudget | null>(null);

  return (
    <SectionPageView
      title={t('title')}
      description={t('description')}
      wide
      actions={
        <Select value={month} onValueChange={setMonth}>
          <SelectTrigger className="w-44" aria-label={tBudgets('month')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {months.map((value) => (
              <SelectItem key={value} value={value}>
                {monthLabel(value)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
    >
      {data ? (
        <div className="flex flex-col gap-10">
          <AiBudgetsSummary data={data} />
          <AiBudgetsList
            budgets={data.budgets}
            onAdd={() => setEditing(null)}
            onEdit={setEditing}
            onDelete={setDeleting}
          />
        </div>
      ) : (
        <div className="space-y-6">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      )}
      {editing !== undefined && (
        <AiBudgetsDialog
          workspaceId={workspaceId}
          budget={editing}
          hasWorkspaceBudget={data?.limit != null}
          onClose={() => setEditing(undefined)}
        />
      )}
      {deleting && (
        <AiBudgetsDeleteDialog
          workspaceId={workspaceId}
          budget={deleting}
          onClose={() => setDeleting(null)}
        />
      )}
    </SectionPageView>
  );
}
