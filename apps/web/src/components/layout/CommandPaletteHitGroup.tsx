import type { LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { CommandGroup, CommandItem, CommandSeparator } from '@/components/ui/command';

// A group of palette results the server already matched, listed in its order. Shows a
// "Searching…" row while the first request is out and nothing once it returns empty.
export default function CommandPaletteHitGroup({
  heading,
  icon: Icon,
  prefix,
  hits,
  fetching,
  onSelect,
}: {
  heading: string;
  icon: LucideIcon;
  prefix: string;
  hits: { id: number; label: string }[];
  fetching: boolean;
  onSelect: (id: number) => void;
}) {
  const t = useTranslations('palette');
  if (!hits.length && !fetching) return null;
  return (
    <>
      <CommandSeparator />
      <CommandGroup heading={heading}>
        {!hits.length && (
          <CommandItem value={`${prefix}loading`} disabled>
            <Icon />
            <span className="text-muted-foreground">{t('searching')}</span>
          </CommandItem>
        )}
        {hits.map((hit, i) => (
          <CommandItem key={hit.id} value={`${prefix}${i}`} onSelect={() => onSelect(hit.id)}>
            <Icon />
            <span className="flex-1 truncate" dir="auto">
              {hit.label}
            </span>
          </CommandItem>
        ))}
      </CommandGroup>
    </>
  );
}
