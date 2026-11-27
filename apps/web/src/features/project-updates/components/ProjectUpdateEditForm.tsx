import { useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import type { ProjectHealth, ProjectUpdate } from '@/lib/api/endpoints/supervision';
import { useEditProjectUpdate } from '@/services/supervision.service';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';

const HEALTHS: ProjectHealth[] = ['on_track', 'at_risk', 'off_track'];

export default function ProjectUpdateEditForm({
  projectKey,
  update,
  onClose,
}: {
  projectKey: string;
  update: ProjectUpdate;
  onClose: () => void;
}) {
  const t = useTranslations('projectUpdates');
  const tHealth = useTranslations('common.projectHealth');
  const edit = useEditProjectUpdate(projectKey);
  const [health, setHealth] = useState(update.health);
  const [body, setBody] = useState(update.body);

  const save = () =>
    edit.mutate(
      { id: update.id, health, body: body.trim() },
      {
        onSuccess: () => {
          toast.success(t('saved'));
          onClose();
        },
      },
    );

  return (
    <div className="mt-2 space-y-2">
      <Textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        maxLength={20000}
        dir="auto"
        aria-label={t('edit')}
      />
      <div className="flex items-center justify-between gap-2">
        <Select value={health} onValueChange={(v) => setHealth(v as ProjectHealth)}>
          <SelectTrigger className="w-40" aria-label={t('health')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {HEALTHS.map((h) => (
              <SelectItem key={h} value={h}>
                {tHealth(h)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button size="sm" onClick={save} disabled={edit.isPending}>
            {edit.isPending ? t('saving') : t('save')}
          </Button>
        </div>
      </div>
    </div>
  );
}
