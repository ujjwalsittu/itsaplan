import { notFound, redirect } from 'next/navigation';
import RequireFeature from '@/components/common/permissions/RequireFeature';
import MilestoneDetailPage from '@/features/milestones/MilestoneDetailPage';
import { milestonesPath, projectRefOf } from '@/utils/paths';

export default async function Page({
  params,
}: {
  params: Promise<{ teamRef: string; projectKey: string; milestone: string }>;
}) {
  const { teamRef, projectKey, milestone } = await params;
  const id = Number(milestone);
  if (!Number.isInteger(id)) redirect(milestonesPath(projectRefOf(teamRef, projectKey)));
  if (id <= 0) notFound();

  return (
    <RequireFeature feature="milestones">
      <MilestoneDetailPage milestoneId={id} />
    </RequireFeature>
  );
}
