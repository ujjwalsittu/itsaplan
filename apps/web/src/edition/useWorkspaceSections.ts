'use client';

import type { WorkspaceSummary } from '@/lib/api/endpoints/workspaces';
import type { WorkspaceSection } from '@/features/teams/types/workspaceSection';
import useCoreWorkspaceSections from '../ce/useWorkspaceSections';
import WorkspaceAiBudgetsSection from './ai-budgets/WorkspaceAiBudgetsSection';
import replaceSectionPage from './replaceSectionPage';
import WorkspaceDashboardSection from './workspace-dashboard/WorkspaceDashboardSection';
import WorkspaceScimSection from './WorkspaceScimSection';

export default function useWorkspaceSections(
  workspace: WorkspaceSummary,
  core: WorkspaceSection[],
): WorkspaceSection[] {
  const sections = useCoreWorkspaceSections(workspace, core);
  return replaceSectionPage(
    replaceSectionPage(
      replaceSectionPage(sections, 'scim', WorkspaceScimSection),
      'dashboard',
      WorkspaceDashboardSection,
    ),
    'agent-budgets',
    WorkspaceAiBudgetsSection,
  );
}
