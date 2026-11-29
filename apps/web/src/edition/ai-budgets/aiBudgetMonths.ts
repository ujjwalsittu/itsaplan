import { formatMonthYear } from '@/utils/dates';

const MONTHS = 13;

// 'YYYY-MM' in UTC: the current month first, then the twelve before it.
export function recentMonths(now = new Date()): string[] {
  return Array.from({ length: MONTHS }, (_, back) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 7),
  );
}

// Mid-month at noon, so no time zone moves the label into a neighbouring month.
export function monthLabel(month: string): string {
  return formatMonthYear(new Date(`${month}-15T12:00:00Z`));
}

export function daysInMonth(month: string): number {
  const [year, index] = month.split('-').map(Number);
  return new Date(Date.UTC(year, index, 0)).getUTCDate();
}
