import { useTranslations } from 'next-intl';
import type { ModuleStatus as Status } from '@/lib/api/endpoints/modules';
import { colorDot } from '@/components/common/fields/colorDot';
import { moduleStatusTone } from '../utils/moduleStatus';

// The status dot with its label.
export default function ModuleStatus({ status }: { status: Status }) {
  const t = useTranslations('modules.status');
  return (
    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
      {colorDot(moduleStatusTone(status))}
      {t(status)}
    </span>
  );
}
