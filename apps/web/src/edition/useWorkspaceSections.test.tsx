import assert from 'node:assert/strict';
import { it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import type { WorkspaceSummary } from '@/lib/api/endpoints/workspaces';
import type { WorkspaceSection } from '@/features/teams/types/workspaceSection';
import sections from '../../messages/en/sections.json';
import teams from '../../messages/en/teams.json';
import WorkspaceAiBudgetsSection from './ai-budgets/WorkspaceAiBudgetsSection';
import WorkspaceDashboardSection from './workspace-dashboard/WorkspaceDashboardSection';
import WorkspaceScimSection from './WorkspaceScimSection';
import useWorkspaceSections from './useWorkspaceSections';

function sectionsOf(role: WorkspaceSummary['role']): WorkspaceSection[] {
  let result: WorkspaceSection[] = [];
  function Probe() {
    result = useWorkspaceSections({ id: 1, role } as WorkspaceSummary, []);
    return null;
  }
  renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={{ sections, teams }} timeZone="UTC">
      <Probe />
    </NextIntlClientProvider>,
  );
  return result;
}

it('replaces the dashboard, AI budgets and SCIM previews with the edition pages', () => {
  const byId = new Map(sectionsOf('owner').map((s) => [s.id, s.Component]));
  assert.equal(byId.get('dashboard'), WorkspaceDashboardSection);
  assert.equal(byId.get('agent-budgets'), WorkspaceAiBudgetsSection);
  assert.equal(byId.get('scim'), WorkspaceScimSection);
});

it('gives an admin the AI budgets too', () => {
  const budgets = sectionsOf('admin').find((s) => s.id === 'agent-budgets');
  assert.equal(budgets?.Component, WorkspaceAiBudgetsSection);
});

it('gives an admin the dashboard too', () => {
  const dashboard = sectionsOf('admin').find((s) => s.id === 'dashboard');
  assert.equal(dashboard?.Component, WorkspaceDashboardSection);
});
