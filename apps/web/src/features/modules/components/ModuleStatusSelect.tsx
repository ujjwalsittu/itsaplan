import { useState } from 'react';
import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ModuleStatus } from '@/lib/api/endpoints/modules';
import { Command, CommandGroup, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { colorDot } from '@/components/common/fields/colorDot';
import { Pill } from '@/components/common/fields/Pill';
import { MODULE_STATUS_ORDER, moduleStatusTone } from '../utils/moduleStatus';

// A Pill trigger opening the fixed module status lifecycle.
export default function ModuleStatusSelect({
  value,
  onChange,
}: {
  value: ModuleStatus;
  onChange: (status: ModuleStatus) => void;
}) {
  const t = useTranslations('modules.status');
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Pill active>
          {colorDot(moduleStatusTone(value))}
          {t(value)}
        </Pill>
      </PopoverTrigger>
      <PopoverContent className="w-48 p-0" align="start">
        <Command>
          <CommandList>
            <CommandGroup>
              {MODULE_STATUS_ORDER.map((s) => (
                <CommandItem
                  key={s}
                  value={t(s)}
                  onSelect={() => {
                    onChange(s);
                    setOpen(false);
                  }}
                >
                  {colorDot(moduleStatusTone(s))}
                  <span className="flex-1">{t(s)}</span>
                  {s === value && <Check className="ms-auto" />}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
