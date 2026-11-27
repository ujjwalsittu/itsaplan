import type { WorkspaceSection } from '@/features/teams/types/workspaceSection';

export default function replaceSectionPage(
  sections: WorkspaceSection[],
  id: string,
  Component: WorkspaceSection['Component'],
): WorkspaceSection[] {
  return sections.map((section) => (section.id === id ? { ...section, Component } : section));
}
