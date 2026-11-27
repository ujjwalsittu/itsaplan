'use client';

import { useTranslations } from 'next-intl';
import FullPageView from '@/components/common/page/FullPageView';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useBriefQuery } from '@/services/supervision.service';
import BriefBlocked from './components/BriefBlocked';
import BriefDone from './components/BriefDone';
import BriefMarkSeenButton from './components/BriefMarkSeenButton';
import BriefMilestones from './components/BriefMilestones';
import BriefNeedsMe from './components/BriefNeedsMe';
import BriefProjects from './components/BriefProjects';
import BriefSummary from './components/BriefSummary';

// The Brief (/brief): what changed since the reader last looked and what needs them,
// across every project they can read.
export default function BriefPage() {
  const t = useTranslations('brief');
  useDocumentTitle(t('title'));
  const { data: brief, isPending, isError } = useBriefQuery();

  return (
    <FullPageView
      wide
      label={t('title')}
      title={t('title')}
      description={t('description')}
      actions={<BriefMarkSeenButton />}
    >
      {isPending && <p className="text-sm text-muted-foreground">{t('loading')}</p>}
      {isError && <p className="text-sm text-muted-foreground">{t('loadFailed')}</p>}
      {brief && (
        <>
          <BriefSummary brief={brief} />
          <BriefMilestones rows={brief.milestonesDue} />
          <div className="grid gap-6 lg:grid-cols-3">
            <BriefNeedsMe rows={brief.needsMe} />
            <BriefBlocked rows={brief.blocked} />
            <BriefDone groups={brief.done} />
          </div>
          <BriefProjects rows={brief.projects} />
        </>
      )}
    </FullPageView>
  );
}
