import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { WIDGET_DEFAULTS, type WidgetType } from '@/utils/dashboardWidgets';
import dashboards from '../../../../messages/en/dashboards.json';
import { WIDGET_GROUPS } from './widgetCatalog';

describe('widget catalog', () => {
  const listed = WIDGET_GROUPS.flatMap((g) => g.types);

  it('lists every widget type once, each with defaults and a label', () => {
    assert.deepEqual([...listed].sort(), Object.keys(WIDGET_DEFAULTS).sort());
    assert.equal(new Set(listed).size, listed.length);
    for (const type of listed)
      assert.ok(dashboards.widgets[type as keyof typeof dashboards.widgets]);
  });

  it('offers the project health and milestone progress widgets', () => {
    for (const type of ['project_health', 'milestone_progress'] as WidgetType[]) {
      assert.ok(listed.includes(type), type);
    }
  });
});
