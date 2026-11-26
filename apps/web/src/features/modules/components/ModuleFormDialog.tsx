'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import type { Module, ModuleStatus } from '@/lib/api/endpoints/modules';
import { ApiError } from '@/lib/api/core/client';
import { useShell } from '@/context/shellContext';
import Modal from '@/components/common/overlay/Modal';
import DatePill from '@/components/common/fields/DatePill';
import AssigneeSelect from '@/components/common/fields/AssigneeSelect';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useCreateModule, useUpdateModule } from '@/services/modules.service';
import ModuleStatusSelect from './ModuleStatusSelect';

// Creating a module or editing one: name, description, status, lead and optional
// start and target days.
export default function ModuleFormDialog({
  projectKey,
  mod,
  onClose,
}: {
  projectKey: string;
  mod?: Module;
  onClose: () => void;
}) {
  const t = useTranslations('modules');
  const tCommon = useTranslations('common');
  const { project } = useShell();
  const [name, setName] = useState(mod?.name ?? '');
  const [description, setDescription] = useState(mod?.description ?? '');
  const [status, setStatus] = useState<ModuleStatus>(mod?.status ?? 'planned');
  const [leadUserId, setLeadUserId] = useState<string | null>(mod?.leadUserId ?? null);
  const [startDate, setStartDate] = useState<string | null>(mod?.startDate ?? null);
  const [targetDate, setTargetDate] = useState<string | null>(mod?.targetDate ?? null);
  const create = useCreateModule(projectKey);
  const update = useUpdateModule();
  const saving = create.isPending || update.isPending;

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const input = {
      name: trimmed,
      description: description.trim(),
      status,
      leadUserId,
      startDate,
      targetDate,
    };
    try {
      if (mod) await update.mutateAsync({ id: mod.id, patch: input });
      else await create.mutateAsync(input);
      toast.success(mod ? t('form.saved') : t('form.created'));
      onClose();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('form.saveFailed'));
    }
  };

  return (
    <Modal
      title={mod ? t('form.editTitle') : t('form.newTitle')}
      scope={projectKey}
      onClose={onClose}
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="module-name">{t('form.name')}</Label>
          <Input
            id="module-name"
            value={name}
            autoFocus
            dir="auto"
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && name.trim() && void submit()}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="module-description">{t('form.description')}</Label>
          <Textarea
            id="module-description"
            value={description}
            dir="auto"
            placeholder={t('form.descriptionPlaceholder')}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-4">
          <div className="flex flex-col gap-1.5">
            <Label>{t('form.status')}</Label>
            <ModuleStatusSelect value={status} onChange={setStatus} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>{t('form.lead')}</Label>
            <AssigneeSelect
              assignees={project?.assignees ?? []}
              value={leadUserId}
              onChange={setLeadUserId}
              placeholder={t('noLead')}
            />
          </div>
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-4">
          <div className="flex flex-col gap-1.5">
            <Label>{t('form.startDate')}</Label>
            <DatePill
              value={startDate}
              placeholder={t('form.noStartDate')}
              onChange={setStartDate}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>{t('form.targetDate')}</Label>
            <DatePill
              value={targetDate}
              placeholder={t('form.noTargetDate')}
              onChange={setTargetDate}
            />
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {tCommon('cancel')}
          </Button>
          <Button disabled={!name.trim() || saving} onClick={() => void submit()}>
            {saving ? tCommon('saving') : mod ? tCommon('save') : t('form.create')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
