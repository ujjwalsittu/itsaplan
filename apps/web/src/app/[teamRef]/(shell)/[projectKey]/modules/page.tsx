import RequireFeature from '@/components/common/permissions/RequireFeature';
import ModulesPage from '@/features/modules/ModulesPage';

export default function Page() {
  return (
    <RequireFeature feature="modules">
      <ModulesPage />
    </RequireFeature>
  );
}
