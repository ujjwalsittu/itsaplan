import type { ReactNode } from 'react';

// One column of the Brief: a heading with its count, and the rows or an empty line.
export default function BriefColumn({
  title,
  count,
  empty,
  children,
}: {
  title: string;
  count: number;
  empty: string;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0">
      <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
        {title}
        <span className="rounded bg-secondary px-1.5 text-xs font-medium text-secondary-foreground">
          {count}
        </span>
      </h2>
      {count === 0 ? (
        <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <div className="flex flex-col gap-2">{children}</div>
      )}
    </section>
  );
}
