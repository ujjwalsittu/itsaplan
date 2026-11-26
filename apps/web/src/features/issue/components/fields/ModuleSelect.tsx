import { useState } from 'react';
import { Boxes, Check, CircleDashed } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useModuleOptionsQuery } from '@/services/modules.service';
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

// A Pill trigger opening the project's modules, for placing an issue in any number of
// them. Value is the module ids; every change hands over the whole new set.
export default function ModuleSelect({
  projectKey,
  value,
  onChange,
}: {
  projectKey: string;
  value: number[];
  onChange: (ids: number[]) => void;
}) {
  const t = useTranslations('issue.moduleSelect');
  const [open, setOpen] = useState(false);
  const { data } = useModuleOptionsQuery(projectKey);
  const modules = data ?? [];
  const chosen = modules.filter((m) => value.includes(m.id));
  const label =
    chosen.length === 0
      ? t('label')
      : chosen.length === 1
        ? chosen[0].name
        : t('count', { count: chosen.length });

  const toggle = (id: number) =>
    onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Pill active={chosen.length > 0}>
          {chosen.length > 0 ? <Boxes /> : <CircleDashed />}
          <span className="truncate">{label}</span>
        </Pill>
      </PopoverTrigger>
      <PopoverContent className="w-56 p-0" align="start">
        <Command>
          <CommandInput placeholder={t('search')} />
          <CommandList>
            <CommandEmpty>{t('empty')}</CommandEmpty>
            <CommandGroup>
              {modules.map((m) => (
                <CommandItem key={m.id} value={m.name} onSelect={() => toggle(m.id)}>
                  <Boxes />
                  <span className="flex-1 truncate">{m.name}</span>
                  {value.includes(m.id) && <Check className="ms-auto" />}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
