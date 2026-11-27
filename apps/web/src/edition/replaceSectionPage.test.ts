import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { WorkspaceSection } from '@/features/teams/types/workspaceSection';
import replaceSectionPage from './replaceSectionPage';

const section = (id: string): WorkspaceSection => ({
  id,
  label: id,
  icon: (() => null) as unknown as WorkspaceSection['icon'],
  group: 'settings',
});

describe('replaceSectionPage', () => {
  it('swaps the page of the named section only', () => {
    const Page = () => null;
    const result = replaceSectionPage([section('sso'), section('scim')], 'scim', Page);
    assert.deepEqual(
      result.map((s) => s.Component),
      [undefined, Page],
    );
    assert.deepEqual(
      result.map((s) => s.id),
      ['sso', 'scim'],
    );
  });

  it('leaves the list as it is when the section is absent', () => {
    const list = [section('sso')];
    assert.deepEqual(
      replaceSectionPage(list, 'scim', () => null),
      list,
    );
  });
});
