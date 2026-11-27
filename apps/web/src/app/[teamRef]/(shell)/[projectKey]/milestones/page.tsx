import RequireFeature from '@/components/common/permissions/RequireFeature';
import MilestonesPage from '@/features/milestones/MilestonesPage';

export default function Page() {
  return (
    <RequireFeature feature="milestones">
      <MilestonesPage />
    </RequireFeature>
  );
}
