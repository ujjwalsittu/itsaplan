import { useRouter } from 'next/navigation';
import { Boxes } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useModuleSearchQuery } from '@/services/modules.service';
import { usePermissions } from '@/hooks/usePermissions';
import { useProjectFeatures } from '@/hooks/useProjectFeatures';
import { modulePath } from '@/utils/paths';
import { MODULE_PREFIX } from '@/utils/commandFilter';
import CommandPaletteHitGroup from './CommandPaletteHitGroup';

// The open project's modules whose name matches.
export default function CommandPaletteModules({
  projectKey,
  query,
  enabled,
  onClose,
}: {
  projectKey: string | null;
  query: string;
  enabled: boolean;
  onClose: () => void;
}) {
  const t = useTranslations('palette');
  const router = useRouter();
  const { can } = usePermissions();
  const features = useProjectFeatures();
  const allowed = enabled && features.modules && can('cycles', 'read');
  const search = useModuleSearchQuery(projectKey, query, { enabled: allowed });
  if (!allowed || !projectKey) return null;
  return (
    <CommandPaletteHitGroup
      heading={t('modules')}
      icon={Boxes}
      prefix={MODULE_PREFIX}
      hits={(search.data ?? []).map((m) => ({ id: m.id, label: m.name }))}
      fetching={search.isFetching}
      onSelect={(id) => {
        onClose();
        router.push(modulePath(projectKey, id));
      }}
    />
  );
}
