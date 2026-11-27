import { useState } from 'react';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ProjectDetail } from '@/lib/api/endpoints/projects';
import { usePermissions } from '@/hooks/usePermissions';
import { usePersistedOpen } from '@/hooks/usePersistedOpen';
import { useSession } from '@/lib/auth-client';
import { Button } from '@/components/ui/button';
import { useIssueDecisionsQuery } from '@/services/supervision.service';
import { sortDecisions } from '../../utils/decisions';
import IssueDecisionAskForm from './IssueDecisionAskForm';
import IssueDecisionItem from './IssueDecisionItem';
import IssueSectionHeading from './IssueSectionHeading';

// The decisions asked on the issue: open ones first, then the answered and
// withdrawn ones. Editors ask; only the asked person answers.
export default function IssueDecisionsPanel({
  project,
  issueId,
}: {
  project: ProjectDetail;
  issueId: number;
}) {
  const t = useTranslations('supervision.decisions');
  const { can } = usePermissions();
  const canEdit = can('work_items', 'edit');
  const { data: session } = useSession();
  const userId = session?.user.id ?? null;
  const { open, toggle } = usePersistedOpen('issue-decisions-open');
  const [asking, setAsking] = useState(false);
  const decisions = sortDecisions(useIssueDecisionsQuery(issueId).data ?? []);
  const openCount = decisions.filter((d) => d.status === 'open').length;

  if (decisions.length === 0 && !canEdit) return null;

  return (
    <div className={`mt-6 border-t pt-5 ${open ? '' : '-mb-2'}`}>
      <div className={`flex h-7 items-center justify-between gap-3 ${open ? 'mb-3' : ''}`}>
        <IssueSectionHeading
          label={t('title')}
          open={open}
          onToggle={toggle}
          tally={openCount > 0 ? String(openCount) : undefined}
        />
        {open && canEdit && !asking && (
          <Button variant="ghost" size="sm" className="h-7 gap-1.5" onClick={() => setAsking(true)}>
            <Plus className="size-4" /> {t('ask')}
          </Button>
        )}
      </div>
      {open && (
        <div className="flex flex-col gap-2">
          {asking && (
            <IssueDecisionAskForm
              project={project}
              issueId={issueId}
              onClose={() => setAsking(false)}
            />
          )}
          {decisions.length === 0 && !asking && (
            <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">
              {t('empty')}
            </p>
          )}
          {decisions.map((decision) => (
            <IssueDecisionItem
              key={decision.id}
              project={project}
              issueId={issueId}
              decision={decision}
              userId={userId}
            />
          ))}
        </div>
      )}
    </div>
  );
}
