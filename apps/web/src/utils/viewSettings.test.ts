import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_LOCALE } from '@/i18n/locales';
import { setDisplayLocale } from './dates';
import {
  DISPLAY_PROPERTIES,
  defaultViewSettings,
  isFieldEnabled,
  normalizeSavedDisplay,
  offeredDisplayProperties,
  withoutHiddenSections,
} from './viewSettings';
import { projectFeatures } from './projectFeatures';

describe('normalizeSavedDisplay', () => {
  it('falls back to the kanban defaults for a display that is not an object', () => {
    for (const blob of [null, undefined, 'kanban', 42, []]) {
      assert.deepEqual(normalizeSavedDisplay(blob), {
        layout: 'kanban',
        ...defaultViewSettings('kanban'),
      });
    }
  });

  it('falls back to kanban for an unknown layout', () => {
    assert.equal(normalizeSavedDisplay({ layout: 'board' }).layout, 'kanban');
  });

  it('keeps a known layout and its valid settings', () => {
    const display = normalizeSavedDisplay({ layout: 'table', showEmptyGroups: false });
    assert.equal(display.layout, 'table');
    assert.equal(display.showEmptyGroups, false);
  });

  it('forces a non-boolean flag to its default', () => {
    assert.equal(
      normalizeSavedDisplay({ layout: 'kanban', showEmptyGroups: 'yes' }).showEmptyGroups,
      defaultViewSettings('kanban').showEmptyGroups,
    );
  });
});

describe('defaultViewSettings', () => {
  it('starts the week on Monday, and on Saturday in Persian', () => {
    assert.equal(defaultViewSettings('calendar').weekStart, 1);
    setDisplayLocale('fa');
    try {
      assert.equal(defaultViewSettings('calendar').weekStart, 6);
    } finally {
      setDisplayLocale(DEFAULT_LOCALE);
    }
  });
});

describe('milestone and module fields', () => {
  it('keeps them as a saved grouping and as display properties', () => {
    const display = normalizeSavedDisplay({
      layout: 'table',
      group: 'milestone',
      subgroup: 'module',
      properties: ['milestone', 'module'],
    });
    assert.equal(display.group, 'milestone');
    assert.equal(display.subgroup, 'module');
    assert.deepEqual(display.properties, ['milestone', 'module']);
    assert.ok(DISPLAY_PROPERTIES.includes('milestone') && DISPLAY_PROPERTIES.includes('module'));
  });
});

describe('milestone and module sections', () => {
  const on = projectFeatures({ milestonesEnabled: true, modulesEnabled: true } as never);
  const off = projectFeatures({ milestonesEnabled: false, modulesEnabled: false } as never);

  it('offers their grouping fields and properties only while they are on', () => {
    for (const field of ['milestone', 'module'] as const) {
      assert.equal(isFieldEnabled(field, on), true);
      assert.equal(isFieldEnabled(field, off), false);
      assert.ok(offeredDisplayProperties(on).includes(field));
      assert.ok(!offeredDisplayProperties(off).includes(field));
    }
  });

  it('drops them from a display built while they were on', () => {
    const display = {
      ...defaultViewSettings('table'),
      group: 'milestone' as const,
      subgroup: 'module' as const,
      properties: ['id' as const, 'milestone' as const, 'module' as const],
    };
    const stripped = withoutHiddenSections(display, off);
    assert.equal(stripped.group, 'status');
    assert.equal(stripped.subgroup, 'none');
    assert.deepEqual(stripped.properties, ['id']);
  });
});
