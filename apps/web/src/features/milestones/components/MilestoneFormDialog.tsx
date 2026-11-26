'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import type { Milestone } from '@/lib/api/endpoints/milestones';
import { ApiError } from '@/lib/api/core/client';
import Modal from '@/components/common/overlay/Modal';
import DatePill from '@/components/common/fields/DatePill';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useCreateMilestone, useUpdateMilestone } from '@/services/milestones.service';

// Creating a milestone or editing one: title, description and an optional target day.
export default function MilestoneFormDialog({
  projectKey,
  milestone,
  onClose,
}: {
  projectKey: string;
  milestone?: Milestone;
  onClose: () => void;
}) {
  const t = useTranslations('milestones');
  const tCommon = useTranslations('common');
  const [title, setTitle] = useState(milestone?.title ?? '');
  const [description, setDescription] = useState(milestone?.description ?? '');
  const [targetDate, setTargetDate] = useState<string | null>(milestone?.targetDate ?? null);
  const create = useCreateMilestone(projectKey);
  const update = useUpdateMilestone();
  const saving = create.isPending || update.isPending;

  const submit = async () => {
    const trimmed = title.trim();
    if (!trimmed) return;
    const input = { title: trimmed, description: description.trim(), targetDate };
    try {
      if (milestone) await update.mutateAsync({ id: milestone.id, patch: input });
      else await create.mutateAsync(input);
      toast.success(milestone ? t('form.saved') : t('form.created'));
      onClose();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('form.saveFailed'));
    }
  };

  return (
    <Modal
      title={milestone ? t('form.editTitle') : t('form.newTitle')}
      scope={projectKey}
      onClose={onClose}
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="milestone-title">{t('form.title')}</Label>
          <Input
            id="milestone-title"
            value={title}
            autoFocus
            dir="auto"
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && title.trim() && void submit()}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="milestone-description">{t('form.description')}</Label>
          <Textarea
            id="milestone-description"
            value={description}
            dir="auto"
            placeholder={t('form.descriptionPlaceholder')}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label>{t('form.targetDate')}</Label>
          <DatePill value={targetDate} placeholder={t('noTargetDate')} onChange={setTargetDate} />
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {tCommon('cancel')}
          </Button>
          <Button disabled={!title.trim() || saving} onClick={() => void submit()}>
            {saving ? tCommon('saving') : milestone ? tCommon('save') : t('form.create')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
