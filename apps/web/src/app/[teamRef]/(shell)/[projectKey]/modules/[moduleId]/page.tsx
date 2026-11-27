import { notFound, redirect } from 'next/navigation';
import RequireFeature from '@/components/common/permissions/RequireFeature';
import ModuleDetailPage from '@/features/modules/ModuleDetailPage';
import { modulesPath, projectRefOf } from '@/utils/paths';

export default async function Page({
  params,
}: {
  params: Promise<{ teamRef: string; projectKey: string; moduleId: string }>;
}) {
  const { teamRef, projectKey, moduleId } = await params;
  const id = Number(moduleId);
  if (!Number.isInteger(id)) redirect(modulesPath(projectRefOf(teamRef, projectKey)));
  if (id <= 0) notFound();

  return (
    <RequireFeature feature="modules">
      <ModuleDetailPage moduleId={id} />
    </RequireFeature>
  );
}
