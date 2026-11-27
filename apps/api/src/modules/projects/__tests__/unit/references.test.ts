import { describe, it, expect } from 'bun:test';
import { mapDisplay, mapFilters, type References } from '../../references';

const refs: References = {
  map: (kind, id) => (kind === 'milestone' ? Number(id) + 100 : kind === 'module' ? undefined : id),
  fieldType: () => undefined,
};

describe('references', () => {
  it('maps milestone group keys and drops module ones the copy has no row for', () => {
    const out = mapDisplay(
      { hiddenGroups: ['m5', 'm-none', 'o3', 'o-none'], pinnedGroup: 'm6' },
      refs,
    ) as { hiddenGroups: string[]; pinnedGroup: string };
    expect(out.hiddenGroups).toEqual(['m105', 'm-none', 'o-none']);
    expect(out.pinnedGroup).toBe('m106');
  });

  it('maps the values of a milestone condition', () => {
    const out = mapFilters(
      { conditions: [{ id: 'x', field: 'milestone', op: 'is', values: [5, null] }] },
      refs,
    ) as { conditions: { values: unknown[] }[] };
    expect(out.conditions[0]!.values).toEqual([105, null]);
  });
});
