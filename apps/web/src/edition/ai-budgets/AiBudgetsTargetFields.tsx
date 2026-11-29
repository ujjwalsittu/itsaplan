'use client';

import { useTranslations } from 'next-intl';
import { useTeamsQuery } from '@/services/teams.service';
import { useAiAgentsQuery } from '@/services/aiAgents.service';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { AiBudgetScope } from './aiBudgets.service';
import type { BudgetedTargets } from './aiBudgetTargets';

export interface AiBudgetTarget {
  scope: AiBudgetScope;
  teamId: string;
  agentId: string;
}

// What a new budget covers: the workspace, one of its teams, or an internal agent of one
// of them. External agents run on their own machines, so no budget covers them. A team or
// an agent that already has a budget is not offered.
export default function AiBudgetsTargetFields({
  workspaceId,
  scopes,
  budgeted,
  value,
  onChange,
}: {
  workspaceId: number;
  scopes: AiBudgetScope[];
  budgeted: BudgetedTargets;
  value: AiBudgetTarget;
  onChange: (next: AiBudgetTarget) => void;
}) {
  const t = useTranslations('edition.aiBudgets.dialog');
  const tScopes = useTranslations('edition.aiBudgets.scopes');
  const teams =
    useTeamsQuery().data?.filter(
      (team) =>
        team.workspaceId === workspaceId &&
        !(value.scope === 'team' && budgeted.teamIds.has(team.id)),
    ) ?? [];
  const teamId = value.scope === 'workspace' || !value.teamId ? null : Number(value.teamId);
  const agents =
    useAiAgentsQuery(value.scope === 'agent' ? teamId : null).data?.filter(
      (agent) => agent.kind === 'internal' && !budgeted.agentIds.has(agent.id),
    ) ?? [];

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-1.5">
        <Label htmlFor="ai-budget-scope">{t('scope')}</Label>
        <Select
          value={value.scope}
          onValueChange={(scope) =>
            onChange({ scope: scope as AiBudgetScope, teamId: '', agentId: '' })
          }
        >
          <SelectTrigger id="ai-budget-scope" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {scopes.map((scope) => (
              <SelectItem key={scope} value={scope}>
                {tScopes(scope)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {value.scope !== 'workspace' && (
        <div className="space-y-1.5">
          <Label htmlFor="ai-budget-team">{t('team')}</Label>
          <Select
            value={value.teamId}
            onValueChange={(next) => onChange({ ...value, teamId: next, agentId: '' })}
          >
            <SelectTrigger id="ai-budget-team" className="w-full" aria-required="true">
              <SelectValue placeholder={t('selectTeam')} />
            </SelectTrigger>
            <SelectContent>
              {teams.map((team) => (
                <SelectItem key={team.id} value={String(team.id)}>
                  {team.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {value.scope === 'agent' && (
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="ai-budget-agent">{t('agent')}</Label>
          <Select
            value={value.agentId}
            onValueChange={(agentId) => onChange({ ...value, agentId })}
            disabled={teamId == null}
          >
            <SelectTrigger id="ai-budget-agent" className="w-full" aria-required="true">
              <SelectValue placeholder={t('selectAgent')} />
            </SelectTrigger>
            <SelectContent>
              {agents.map((agent) => (
                <SelectItem key={agent.id} value={String(agent.id)}>
                  {agent.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {teamId != null && agents.length === 0 && (
            <p className="text-xs text-muted-foreground">{t('noAgents')}</p>
          )}
        </div>
      )}
    </div>
  );
}
