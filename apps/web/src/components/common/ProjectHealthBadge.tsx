import { useTranslations } from 'next-intl';
import type { ProjectHealth } from '@/lib/api/endpoints/supervision';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { healthTone, type HealthTone } from '@/utils/projectHealth';

const TONE: Record<HealthTone, string> = {
  good: 'text-foreground',
  warn: 'text-warning',
  bad: 'text-destructive-text',
};

export default function ProjectHealthBadge({ health }: { health: ProjectHealth }) {
  const t = useTranslations('common.projectHealth');
  return (
    <Badge variant="outline" className={cn(TONE[healthTone(health)])}>
      {t(health)}
    </Badge>
  );
}
