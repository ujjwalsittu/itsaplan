import { useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import type { ProjectHealth } from '@/lib/api/endpoints/supervision';
import { useCreateProjectUpdate } from '@/services/supervision.service';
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

export default function ProjectUpdateForm({ projectKey }: { projectKey: string }) {
  const t = useTranslations('projectUpdates');
  const tHealth = useTranslations('common.projectHealth');
  const create = useCreateProjectUpdate(projectKey);
  const [health, setHealth] = useState<ProjectHealth>('on_track');
  const [body, setBody] = useState('');

  const post = () =>
    create.mutate(
      { health, body: body.trim() },
      {
        onSuccess: () => {
          setBody('');
          toast.success(t('posted'));
        },
      },
    );

  return (
    <div className="space-y-2 border-t px-4 py-3">
      <Textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder={t('bodyPlaceholder')}
        maxLength={20000}
        dir="auto"
        aria-label={t('post')}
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
        <Button size="sm" onClick={post} disabled={create.isPending}>
          {create.isPending ? t('posting') : t('post')}
        </Button>
      </div>
    </div>
  );
}
