import { useShell } from '@/context/shellContext';
import { colorDot } from '@/components/common/fields/colorDot';

export default function EpicState({ columnId }: { columnId: number }) {
  const { project } = useShell();
  const column = project?.columns.find((c) => c.id === columnId);
  if (!column) return null;

  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      {colorDot(column.color)}
      <span dir="auto" className="truncate">
        {column.name}
      </span>
    </span>
  );
}
