'use client';

import type { WorkspaceSummary } from '@/lib/api/endpoints/workspaces';
import type { WorkspaceSection } from '@/features/teams/types/workspaceSection';
import useCoreWorkspaceSections from '../ce/useWorkspaceSections';
import replaceSectionPage from './replaceSectionPage';
import WorkspaceScimSection from './WorkspaceScimSection';

export default function useWorkspaceSections(
  workspace: WorkspaceSummary,
  core: WorkspaceSection[],
): WorkspaceSection[] {
  return replaceSectionPage(
    useCoreWorkspaceSections(workspace, core),
    'scim',
    WorkspaceScimSection,
  );
}
