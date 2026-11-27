import { useRouter } from 'next/navigation';
import { Flag } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMilestoneSearchQuery } from '@/services/milestones.service';
import { usePermissions } from '@/hooks/usePermissions';
import { useProjectFeatures } from '@/hooks/useProjectFeatures';
import { milestonePath } from '@/utils/paths';
import { MILESTONE_PREFIX } from '@/utils/commandFilter';
import CommandPaletteHitGroup from './CommandPaletteHitGroup';

// The open project's milestones whose title matches.
export default function CommandPaletteMilestones({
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
  const allowed = enabled && features.milestones && can('cycles', 'read');
  const search = useMilestoneSearchQuery(projectKey, query, { enabled: allowed });
  if (!allowed || !projectKey) return null;
  return (
    <CommandPaletteHitGroup
      heading={t('milestones')}
      icon={Flag}
      prefix={MILESTONE_PREFIX}
      hits={(search.data ?? []).map((m) => ({ id: m.id, label: m.title }))}
      fetching={search.isFetching}
      onSelect={(id) => {
        onClose();
        router.push(milestonePath(projectKey, id));
      }}
    />
  );
}
