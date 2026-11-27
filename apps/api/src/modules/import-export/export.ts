import {
  db,
  project,
  projectColumn,
  label,
  cycle,
  milestone,
  projectModule,
  issueModule,
  issueWaiting,
  decisionRequest,
  issue,
  issueLabel,
  issueActivity,
  issueLink,
  user,
} from '@repo/db';
import { eq, and, inArray, isNull } from 'drizzle-orm';
import { HttpError } from '#shared/lib';

// A project's own data, read directly (no import_job involved) and shaped into a
// self-contained, human-readable snapshot: states/cycles/parents/relations are named,
// not id-referenced, and issues carry their own identifier ("MKT-42") rather than a
// database id, so the file reads sensibly opened on its own. No write-back target
// exists yet — this is a download, not round-tripping into anything.

export interface ExportedComment {
  authorName: string | null;
  authorEmail: string | null;
  body: string;
  createdAt: string;
  replyToIndex: number | null;
}

export interface ExportedRelation {
  kind: string;
  targetIdentifier: string;
}

export interface ExportedDecision {
  question: string;
  options: string[];
  status: string;
  answer: string;
  askedEmail: string | null;
  askedByEmail: string | null;
  answeredByEmail: string | null;
  createdAt: string;
  answeredAt: string | null;
}

export interface ExportedWaiting {
  waitingOnEmail: string | null;
  waitingOnText: string;
  note: string;
  createdByEmail: string | null;
  createdAt: string;
}

export interface ExportedIssue {
  identifier: string;
  title: string;
  description: string;
  state: string;
  labels: string[];
  cycle: string | null;
  milestone: string | null;
  modules: string[];
  priority: string | null;
  startDate: string | null;
  dueDate: string | null;
  parentIdentifier: string | null;
  assigneeEmail: string | null;
  comments: ExportedComment[];
  relations: ExportedRelation[];
  decisions: ExportedDecision[];
  // What the issue waits on now; a resolved row is not exported.
  waiting: ExportedWaiting | null;
}

export interface ProjectExport {
  exportedAt: string;
  project: { key: string; name: string; description: string };
  states: { name: string; category: string }[];
  labels: { name: string; color: string }[];
  cycles: { name: string; startDate: string; endDate: string; goal: string }[];
  milestones: { title: string; description: string; targetDate: string | null }[];
  modules: {
    name: string;
    description: string;
    status: string;
    leadEmail: string | null;
    startDate: string | null;
    targetDate: string | null;
  }[];
  issues: ExportedIssue[];
}

export async function exportProject(projectId: number): Promise<ProjectExport> {
  const [projectRow] = await db
    .select({ key: project.key, name: project.name, description: project.description })
    .from(project)
    .where(eq(project.id, projectId));
  if (!projectRow) throw new HttpError(404, 'Project not found');

  const columns = await db
    .select({ id: projectColumn.id, name: projectColumn.name, category: projectColumn.stateType })
    .from(projectColumn)
    .where(eq(projectColumn.projectId, projectId));
  const columnNameById = new Map(columns.map((c) => [c.id, c.name]));

  const labelRows = await db
    .select({ id: label.id, name: label.name, color: label.color })
    .from(label)
    .where(eq(label.projectId, projectId));
  const labelNameById = new Map(labelRows.map((l) => [l.id, l.name]));

  const cycleRows = await db
    .select({
      id: cycle.id,
      name: cycle.name,
      startDate: cycle.startDate,
      endDate: cycle.endDate,
      goal: cycle.goal,
    })
    .from(cycle)
    .where(eq(cycle.projectId, projectId));
  const cycleNameById = new Map(cycleRows.map((c) => [c.id, c.name]));

  const milestoneRows = await db
    .select({
      id: milestone.id,
      title: milestone.title,
      description: milestone.description,
      targetDate: milestone.targetDate,
    })
    .from(milestone)
    .where(eq(milestone.projectId, projectId))
    .orderBy(milestone.position, milestone.id);
  const milestoneTitleById = new Map(milestoneRows.map((m) => [m.id, m.title]));

  const moduleRows = await db
    .select({
      id: projectModule.id,
      name: projectModule.name,
      description: projectModule.description,
      status: projectModule.status,
      leadUserId: projectModule.leadUserId,
      startDate: projectModule.startDate,
      targetDate: projectModule.targetDate,
    })
    .from(projectModule)
    .where(eq(projectModule.projectId, projectId))
    .orderBy(projectModule.position, projectModule.id);
  const moduleNameById = new Map(moduleRows.map((m) => [m.id, m.name]));

  const issueRows = await db
    .select({
      id: issue.id,
      sequenceNumber: issue.sequenceNumber,
      title: issue.title,
      description: issue.description,
      columnId: issue.columnId,
      cycleId: issue.cycleId,
      milestoneId: issue.milestoneId,
      parentId: issue.parentId,
      assigneeUserId: issue.assigneeUserId,
      priority: issue.priority,
      startDate: issue.startDate,
      dueDate: issue.dueDate,
    })
    .from(issue)
    .where(eq(issue.projectId, projectId))
    .orderBy(issue.sequenceNumber);
  const identifierByIssueId = new Map(
    issueRows.map((i) => [i.id, `${projectRow.key}-${i.sequenceNumber}`]),
  );
  const issueIds = issueRows.map((i) => i.id);

  const labelLinks = issueIds.length
    ? await db
        .select({ issueId: issueLabel.issueId, labelId: issueLabel.labelId })
        .from(issueLabel)
        .where(inArray(issueLabel.issueId, issueIds))
    : [];
  const labelsByIssueId = new Map<number, string[]>();
  for (const link of labelLinks) {
    const name = labelNameById.get(link.labelId);
    if (!name) continue;
    const names = labelsByIssueId.get(link.issueId);
    if (names) names.push(name);
    else labelsByIssueId.set(link.issueId, [name]);
  }

  const comments = issueIds.length
    ? await db
        .select({
          id: issueActivity.id,
          issueId: issueActivity.issueId,
          actorName: issueActivity.actorName,
          actorUserId: issueActivity.actorUserId,
          body: issueActivity.body,
          createdAt: issueActivity.createdAt,
          replyToId: issueActivity.replyToId,
        })
        .from(issueActivity)
        .where(and(inArray(issueActivity.issueId, issueIds), eq(issueActivity.kind, 'comment')))
        .orderBy(issueActivity.createdAt)
    : [];

  const relations = issueIds.length
    ? await db
        .select({
          sourceIssueId: issueLink.sourceIssueId,
          targetIssueId: issueLink.targetIssueId,
          kind: issueLink.kind,
        })
        .from(issueLink)
        .where(inArray(issueLink.sourceIssueId, issueIds))
    : [];
  const relationsBySourceId = new Map<number, typeof relations>();
  for (const relation of relations) {
    const forIssue = relationsBySourceId.get(relation.sourceIssueId);
    if (forIssue) forIssue.push(relation);
    else relationsBySourceId.set(relation.sourceIssueId, [relation]);
  }

  const moduleLinks = issueIds.length
    ? await db
        .select({ issueId: issueModule.issueId, moduleId: issueModule.moduleId })
        .from(issueModule)
        .where(inArray(issueModule.issueId, issueIds))
        .orderBy(issueModule.moduleId)
    : [];
  const modulesByIssueId = new Map<number, string[]>();
  for (const link of moduleLinks) {
    const name = moduleNameById.get(link.moduleId);
    if (!name) continue;
    modulesByIssueId.set(link.issueId, [...(modulesByIssueId.get(link.issueId) ?? []), name]);
  }

  const decisions = issueIds.length
    ? await db
        .select()
        .from(decisionRequest)
        .where(inArray(decisionRequest.issueId, issueIds))
        .orderBy(decisionRequest.id)
    : [];
  const decisionsByIssueId = new Map<number, typeof decisions>();
  for (const decision of decisions) {
    const forIssue = decisionsByIssueId.get(decision.issueId);
    if (forIssue) forIssue.push(decision);
    else decisionsByIssueId.set(decision.issueId, [decision]);
  }

  const waiting = issueIds.length
    ? await db
        .select()
        .from(issueWaiting)
        .where(and(inArray(issueWaiting.issueId, issueIds), isNull(issueWaiting.resolvedAt)))
    : [];
  const waitingByIssueId = new Map(waiting.map((w) => [w.issueId, w]));

  const userIds = [
    ...new Set(
      [
        ...issueRows.map((i) => i.assigneeUserId),
        ...comments.map((c) => c.actorUserId),
        ...moduleRows.map((m) => m.leadUserId),
        ...decisions.flatMap((d) => [d.askedUserId, d.askedByUserId, d.answeredByUserId]),
        ...waiting.flatMap((w) => [w.waitingOnUserId, w.createdByUserId]),
      ].filter((id): id is string => id != null),
    ),
  ];
  const emailByUserId = userIds.length
    ? new Map(
        (
          await db
            .select({ id: user.id, email: user.email })
            .from(user)
            .where(inArray(user.id, userIds))
        ).map((u) => [u.id, u.email]),
      )
    : new Map<string, string>();

  const commentsByIssueId = new Map<number, typeof comments>();
  for (const comment of comments) {
    // issue_activity.issue_id is nullable in general (an activity can belong to an
    // initiative instead), but every row here was matched by inArray(..., issueIds).
    const issueId = comment.issueId!;
    const forIssue = commentsByIssueId.get(issueId);
    if (forIssue) forIssue.push(comment);
    else commentsByIssueId.set(issueId, [comment]);
  }

  const email = (userId: string | null) =>
    userId != null ? (emailByUserId.get(userId) ?? null) : null;

  const issues: ExportedIssue[] = issueRows.map((row) => {
    const open = waitingByIssueId.get(row.id);
    const issueComments = commentsByIssueId.get(row.id) ?? [];
    const commentIndexById = new Map(issueComments.map((c, index) => [c.id, index]));
    return {
      identifier: identifierByIssueId.get(row.id)!,
      title: row.title,
      description: row.description,
      state: columnNameById.get(row.columnId) ?? '',
      labels: labelsByIssueId.get(row.id) ?? [],
      cycle: row.cycleId != null ? (cycleNameById.get(row.cycleId) ?? null) : null,
      milestone: row.milestoneId != null ? (milestoneTitleById.get(row.milestoneId) ?? null) : null,
      modules: modulesByIssueId.get(row.id) ?? [],
      priority: row.priority,
      startDate: row.startDate,
      dueDate: row.dueDate,
      parentIdentifier:
        row.parentId != null ? (identifierByIssueId.get(row.parentId) ?? null) : null,
      assigneeEmail:
        row.assigneeUserId != null ? (emailByUserId.get(row.assigneeUserId) ?? null) : null,
      comments: issueComments.map((c) => ({
        authorName: c.actorName,
        authorEmail: c.actorUserId != null ? (emailByUserId.get(c.actorUserId) ?? null) : null,
        body: c.body ?? '',
        createdAt: c.createdAt.toISOString(),
        replyToIndex: c.replyToId != null ? (commentIndexById.get(c.replyToId) ?? null) : null,
      })),
      relations: (relationsBySourceId.get(row.id) ?? [])
        .map((r) => ({ kind: r.kind, targetIdentifier: identifierByIssueId.get(r.targetIssueId) }))
        .filter((r): r is ExportedRelation => r.targetIdentifier != null),
      decisions: (decisionsByIssueId.get(row.id) ?? []).map((d) => ({
        question: d.question,
        options: d.options,
        status: d.status,
        answer: d.answer,
        askedEmail: email(d.askedUserId),
        askedByEmail: email(d.askedByUserId),
        answeredByEmail: email(d.answeredByUserId),
        createdAt: d.createdAt.toISOString(),
        answeredAt: d.answeredAt?.toISOString() ?? null,
      })),
      waiting: open
        ? {
            waitingOnEmail: email(open.waitingOnUserId),
            waitingOnText: open.waitingOnText,
            note: open.note,
            createdByEmail: email(open.createdByUserId),
            createdAt: open.createdAt.toISOString(),
          }
        : null,
    };
  });

  return {
    exportedAt: new Date().toISOString(),
    project: projectRow,
    states: columns.map((c) => ({ name: c.name, category: c.category })),
    labels: labelRows.map((l) => ({ name: l.name, color: l.color })),
    cycles: cycleRows.map((c) => ({
      name: c.name,
      startDate: c.startDate,
      endDate: c.endDate,
      goal: c.goal,
    })),
    milestones: milestoneRows.map(({ id: _, ...m }) => m),
    modules: moduleRows.map(({ id: _, leadUserId, ...m }) => ({
      ...m,
      leadEmail: email(leadUserId),
    })),
    issues,
  };
}
