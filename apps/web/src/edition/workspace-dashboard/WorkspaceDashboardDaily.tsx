import WorkspaceDashboardBars from './WorkspaceDashboardBars';
import WorkspaceDashboardBlock from './WorkspaceDashboardBlock';
import WorkspaceDashboardFigures from './WorkspaceDashboardFigures';
import WorkspaceDashboardRows from './WorkspaceDashboardRows';

// A figure over the window: its total, a bar a day, and who added most to it.
export default function WorkspaceDashboardDaily({
  title,
  totalLabel,
  days,
  top,
  empty,
  format,
}: {
  title: string;
  totalLabel: string;
  days: { day: string; value: number }[];
  top: { key: string; label: string; value: number }[];
  empty: string;
  format: (value: number) => string;
}) {
  const total = days.reduce((sum, d) => sum + d.value, 0);
  return (
    <WorkspaceDashboardBlock title={title} className="lg:col-span-7">
      <WorkspaceDashboardFigures
        figures={[{ key: 'total', value: format(total), label: totalLabel }]}
      />
      <WorkspaceDashboardBars days={days} format={format} />
      <WorkspaceDashboardRows
        rows={top.map((row) => ({ key: row.key, label: row.label, trailing: format(row.value) }))}
        empty={empty}
      />
    </WorkspaceDashboardBlock>
  );
}
