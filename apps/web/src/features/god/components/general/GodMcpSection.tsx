'use client';

import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import type { McpSettings } from '@/lib/api/endpoints/god';
import SettingsCard from '@/components/common/page/SettingsCard';
import SettingsRow from '@/components/common/page/SettingsRow';
import SettingsSection from '@/components/common/page/SettingsSection';
import { Switch } from '@/components/ui/switch';
import { useUpdateInstanceMcpSettings } from '../../services/god.service';

export default function GodMcpSection({ settings }: { settings: McpSettings }) {
  const t = useTranslations('god.general');
  const update = useUpdateInstanceMcpSettings();

  async function setAdminTools(mcpAdminTools: boolean) {
    try {
      await update.mutateAsync({ mcpAdminTools });
      toast.success(t('mcpSaved'));
    } catch {
      // The failure already surfaced through the global mutation error toast.
    }
  }

  return (
    <SettingsSection title={t('mcp')}>
      <SettingsCard>
        <SettingsRow
          title={t('mcpAdminTools')}
          description={t('mcpAdminToolsHint')}
          control={
            <Switch
              aria-label={t('mcpAdminTools')}
              checked={settings.mcpAdminTools}
              disabled={update.isPending}
              onCheckedChange={(checked) => void setAdminTools(checked)}
            />
          }
        />
      </SettingsCard>
    </SettingsSection>
  );
}
