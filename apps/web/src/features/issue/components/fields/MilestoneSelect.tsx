import { useState, type ReactNode } from 'react';
import { Check, CircleDashed, Flag } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMilestoneOptionsQuery } from '@/services/milestones.service';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Pill } from '@/components/common/fields/Pill';

// A Pill trigger opening the project's milestones, for counting an issue toward one.
// Value is the milestone id or null.
export default function MilestoneSelect({
  projectKey,
  value,
  onChange,
  trigger,
}: {
  projectKey: string;
  value: number | null;
  onChange: (id: number | null) => void;
  // Replaces the pill where a caller needs its own (a Timeline cell).
  trigger?: ReactNode;
}) {
  const t = useTranslations('issue.milestoneSelect');
  const [open, setOpen] = useState(false);
  const { data } = useMilestoneOptionsQuery(trigger && !open ? null : projectKey);
  const milestones = data ?? [];
  const current = milestones.find((m) => m.id === value) ?? null;

  const select = (id: number | null) => {
    onChange(id);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {trigger ?? (
          <Pill active={value != null}>
            {value != null ? <Flag /> : <CircleDashed />}
            <span className="truncate">{current?.title ?? t('label')}</span>
          </Pill>
        )}
      </PopoverTrigger>
      <PopoverContent className="w-56 p-0" align="start">
        <Command>
          <CommandInput placeholder={t('search')} />
          <CommandList>
            <CommandEmpty>{t('empty')}</CommandEmpty>
            <CommandGroup>
              <CommandItem value={t('none')} onSelect={() => select(null)}>
                <CircleDashed />
                <span className="flex-1">{t('none')}</span>
                {value == null && <Check className="ms-auto" />}
              </CommandItem>
              {milestones.map((m) => (
                <CommandItem key={m.id} value={m.title} onSelect={() => select(m.id)}>
                  <Flag />
                  <span className="flex-1 truncate">{m.title}</span>
                  {m.id === value && <Check className="ms-auto" />}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
