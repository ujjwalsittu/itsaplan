'use client';

import { useMemo } from 'react';
import type { Milestone } from '@/lib/api/endpoints/milestones';
import { useShell } from '@/context/shellContext';
import { applyFilters } from '@/utils/filters';
import { defaultsFromFilters } from '@/utils/project';
import { useInitiativeOptionsQuery } from '@/services/initiatives.service';
import { countIssuesByColumn } from '@/features/work-items/utils/wipLimit';
import { useLocalBoardSettings } from '@/hooks/useLocalBoardSettings';
import FilterBar from '@/components/layout/FilterBar';
import DisplayPopover from '@/components/layout/DisplayPopover';
import BoardLayout from '@/features/work-items/components/BoardLayout';

// Where this board's layout and display settings are kept, per milestone.
const MILESTONE_BOARD_STORE_KEY = 'planner_milestone_board_settings';

// The milestone's issues rendered as the work items board with filters and display
// settings, but no saved views. The board is fed a project whose issues are just this
// milestone's, so drag/edit still hit the real issues and the live board refresh
// keeps it current. A new issue created here counts toward the milestone.
export default function MilestoneIssuesBoard({ milestone }: { milestone: Milestone }) {
  const { project, customFields, onOpenIssue, onAddIssue } = useShell();
  const milestoneId = milestone.id;
  const board = useLocalBoardSettings(MILESTONE_BOARD_STORE_KEY, milestoneId);
  const initiativeOptions = useInitiativeOptionsQuery(project?.project.ref ?? null).data ?? [];

  const viewProject = useMemo(() => {
    if (!project) return null;
    const issues = project.issues.filter((i) => i.milestoneId === milestoneId);
    return { ...project, issues: applyFilters(issues, board.filters, project) };
  }, [project, milestoneId, board.filters]);

  if (!project || !viewProject) return null;

  const newIssueDefaults = {
    ...defaultsFromFilters(board.filters, {
      cycles: project.plannedCycles,
      initiatives: initiativeOptions,
    }),
    milestoneId,
  };
  const viewProps = {
    project: viewProject,
    filters: board.filters,
    // Counted across the whole project: the limit belongs to the column, and its
    // other issues occupy it just the same.
    columnCounts: countIssuesByColumn(project.issues),
    customFields,
    settings: board.settings,
    onSettingsChange: board.changeSettings,
    onOpenIssue,
    onAddIssue: (defaults: Parameters<typeof onAddIssue>[0]) =>
      onAddIssue({ ...newIssueDefaults, ...defaults }),
    newIssueDefaults,
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
        <FilterBar
          filters={board.filters}
          onChange={board.setFilters}
          project={project}
          customFields={customFields}
        />
        <DisplayPopover
          view={board.view}
          onViewChange={board.changeView}
          settings={board.settings}
          onSettingsChange={board.changeSettings}
          customFields={customFields}
          issueTypes={project.issueTypes}
        />
      </div>
      <div className="relative flex-1 overflow-hidden">
        <BoardLayout
          {...viewProps}
          view={board.view}
          widthScope="milestones"
          allIssues={project.issues}
        />
      </div>
    </div>
  );
}
