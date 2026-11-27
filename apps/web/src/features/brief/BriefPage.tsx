'use client';

import { useTranslations } from 'next-intl';
import FullPageView from '@/components/common/page/FullPageView';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useProjectsQuery } from '@/services/projects.service';
import { useAccountPreferencesQuery } from '@/services/preferences.service';
import { projectPath } from '@/utils/paths';
import { useBriefQuery } from '@/services/supervision.service';
import { watchedProjectIds } from './utils/watchedProjects';
import BriefLiveRefresh from './components/BriefLiveRefresh';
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
  const { data: prefs } = useAccountPreferencesQuery();
  const { data: projects } = useProjectsQuery();

  // The root redirects here when the Brief is the start page, so the arrow goes to the
  // last project instead, and is hidden when there is none.
  const visible = projects?.filter((project) => !project.isHidden) ?? [];
  const project = visible.find((p) => p.id === prefs?.lastProjectId) ?? visible[0];
  const backHref = project ? projectPath(project.ref) : prefs?.startPage === 'brief' ? null : '/';

  return (
    <FullPageView
      wide
      backHref={backHref}
      label={t('title')}
      title={t('title')}
      description={t('description')}
      actions={<BriefMarkSeenButton />}
    >
      {isPending && <p className="text-sm text-muted-foreground">{t('loading')}</p>}
      {isError && <p className="text-sm text-muted-foreground">{t('loadFailed')}</p>}
      {brief && (
        <>
          {watchedProjectIds(brief.projects.map((row) => row.projectId)).map((id) => (
            <BriefLiveRefresh key={id} projectId={id} />
          ))}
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
