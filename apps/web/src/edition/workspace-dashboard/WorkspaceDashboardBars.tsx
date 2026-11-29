import { formatShortDate } from '@/utils/dates';
import { cn } from '@/lib/utils';

// One bar a day, its height against the busiest day of the window.
export default function WorkspaceDashboardBars({
  days,
  format,
}: {
  days: { day: string; value: number }[];
  format: (value: number) => string;
}) {
  const max = Math.max(...days.map((d) => d.value), 1);
  return (
    <div dir="ltr" className="flex h-22 items-end gap-[3px] border-b border-border/60">
      {days.map((d) => (
        <div
          key={d.day}
          title={`${formatShortDate(d.day)}: ${format(d.value)}`}
          className={cn('flex-1 rounded-sm', d.value > 0 ? 'bg-primary/85' : 'bg-muted/40')}
          style={{ height: d.value > 0 ? `${(d.value / max) * 100}%` : '2px' }}
        />
      ))}
    </div>
  );
}
