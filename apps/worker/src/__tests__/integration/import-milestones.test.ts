import { describe, it, expect } from 'bun:test';
import { randomUUID } from 'node:crypto';
import {
  db,
  workspace,
  team,
  project,
  projectColumn,
  issue,
  issueLink,
  importJob,
  projectMember,
  user,
  issueType,
  milestone,
  projectModule,
  issueModule,
} from '@repo/db';
import { and, eq, asc } from 'drizzle-orm';
import { insertDiscoveredIds, type ClaimedImportJob } from '../../import-store';
import { runCreate, runLink } from '../../import-worker';
import type { SourceReader } from '../../reader';
import type { CanonicalIssue, CanonicalMilestone, CanonicalModule } from '../../canonical';

async function makeJob(projectId?: number): Promise<ClaimedImportJob> {
  let pid = projectId;
  const userId = randomUUID();
  await db.insert(user).values({ id: userId, name: 'Importer', email: `${userId}@example.test` });
  if (pid == null) {
    const [ws] = await db
      .insert(workspace)
      .values({ name: 'Importers' })
      .returning({ id: workspace.id });
    const [teamRow] = await db
      .insert(team)
      .values({ workspaceId: ws!.id, name: 'Importers' })
      .returning({ id: team.id });
    const [projectRow] = await db
      .insert(project)
      .values({ teamId: teamRow!.id, key: randomUUID().slice(0, 8), name: 'Imported' })
      .returning({ id: project.id });
    pid = projectRow!.id;
    await db.insert(projectColumn).values({ projectId: pid, name: 'Backlog', position: 1 });
  }
  const [jobRow] = await db
    .insert(importJob)
    .values({
      projectId: pid,
      createdByUserId: userId,
      source: 'plane',
      phase: 'create',
      status: 'paused',
    })
    .returning({ id: importJob.id });
  return {
    id: jobRow!.id,
    projectId: pid,
    source: 'plane',
    phase: 'create',
    status: 'paused',
    config: {},
    cursor: {},
    attempts: 0,
    credentialCiphertext: null,
    credentialIv: null,
    credentialAuthTag: null,
  };
}

function canonicalIssue(sourceId: string, title: string, extra: Partial<CanonicalIssue> = {}) {
  const base: CanonicalIssue = {
    sourceId,
    sequenceId: 1,
    title,
    descriptionMarkdown: '',
    stateSourceId: 'state-1',
    assigneeEmail: null,
    watcherEmails: [],
    labelSourceIds: [],
    cycleSourceId: null,
    parentSourceId: null,
    priority: null,
    startDate: null,
    dueDate: null,
    customFields: [],
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    archivedAt: null,
  };
  return { ...base, ...extra };
}

function readerFor(
  issues: CanonicalIssue[],
  extra: Partial<SourceReader> = {},
  relations: Record<string, Awaited<ReturnType<SourceReader['listIssueRelations']>>> = {},
): SourceReader {
  return {
    describeSource: async () => ({ name: 'Source project', url: null }),
    listStates: async () => [],
    listLabels: async () => [],
    listCycles: async () => [],
    listCustomFields: async () => [],
    listIssues: async () => ({ items: issues, cursor: null }),
    getIssue: async (id) => issues.find((item) => item.sourceId === id)!,
    listIssueRelations: async (id) => relations[id] ?? [],
    listIssueComments: async () => [],
    listIssueAttachments: async () => [],
    listIssueChecklists: async () => [],
    resolveAttachmentDownload: async () => {
      throw new Error('no download');
    },
    ...extra,
  };
}

async function addMember(projectId: number, email: string): Promise<string> {
  const userId = randomUUID();
  await db.insert(user).values({ id: userId, name: email, email });
  await db.insert(projectMember).values({ projectId, userId, role: 'member' });
  return userId;
}

const M1: CanonicalMilestone = {
  sourceId: 'm-1',
  title: 'Beta',
  description: 'First beta',
  targetDate: '2026-03-01',
};
const M2: CanonicalMilestone = { sourceId: 'm-2', title: 'GA', description: '', targetDate: null };

function moduleOf(sourceId: string, name: string, extra: Partial<CanonicalModule> = {}) {
  const base: CanonicalModule = {
    sourceId,
    name,
    description: '',
    status: 'planned',
    leadEmail: null,
    startDate: null,
    targetDate: null,
  };
  return { ...base, ...extra };
}

describe('milestones, modules and epic types in Create', () => {
  it('imports milestones and links issues to them', async () => {
    const job = await makeJob();
    const issues = [
      canonicalIssue('i-1', 'Alpha work', { milestoneSourceId: 'm-1' }),
      canonicalIssue('i-2', 'Beta work', { milestoneSourceId: 'm-2' }),
      canonicalIssue('i-3', 'No milestone'),
    ];
    await insertDiscoveredIds(job.id, 'milestone', ['m-1', 'm-2']);
    await insertDiscoveredIds(
      job.id,
      'issue',
      issues.map((i) => i.sourceId),
    );
    await runCreate(job, readerFor(issues, { listMilestones: async () => [M1, M2] }));

    const rows = await db
      .select()
      .from(milestone)
      .where(eq(milestone.projectId, job.projectId))
      .orderBy(asc(milestone.position));
    expect(rows.map((r) => [r.title, r.description, r.targetDate, r.position])).toEqual([
      ['Beta', 'First beta', '2026-03-01', 1000],
      ['GA', '', null, 2000],
    ]);
    const made = await db.select().from(issue).where(eq(issue.projectId, job.projectId));
    const byTitle = new Map(made.map((i) => [i.title, i.milestoneId]));
    expect(byTitle.get('Alpha work')).toBe(rows[0]!.id);
    expect(byTitle.get('Beta work')).toBe(rows[1]!.id);
    expect(byTitle.get('No milestone')).toBeNull();
  });

  it('turns the milestones and modules sections on when the job imports them', async () => {
    const job = await makeJob();
    await db
      .update(project)
      .set({ milestonesEnabled: false, modulesEnabled: false })
      .where(eq(project.id, job.projectId));
    await insertDiscoveredIds(job.id, 'milestone', ['m-1']);
    await insertDiscoveredIds(job.id, 'module', ['o-1']);
    await runCreate(
      job,
      readerFor([], {
        listMilestones: async () => [M1],
        listModules: async () => [moduleOf('o-1', 'Auth')],
      }),
    );

    const [row] = await db.select().from(project).where(eq(project.id, job.projectId));
    expect(row).toMatchObject({ milestonesEnabled: true, modulesEnabled: true });
  });

  it('leaves a section off when the job imports none of it', async () => {
    const job = await makeJob();
    await db
      .update(project)
      .set({ milestonesEnabled: false, modulesEnabled: false })
      .where(eq(project.id, job.projectId));
    await runCreate(job, readerFor([]));

    const [row] = await db.select().from(project).where(eq(project.id, job.projectId));
    expect(row).toMatchObject({ milestonesEnabled: false, modulesEnabled: false });
  });

  it('imports modules with membership, status and a matched lead', async () => {
    const job = await makeJob();
    const leadEmail = `lead-${job.id}@example.test`;
    const leadId = await addMember(job.projectId, leadEmail);
    const outsider = `out-${job.id}@example.test`;
    const issues = [
      canonicalIssue('i-1', 'In both', { moduleSourceIds: ['mod-a', 'mod-b'] }),
      canonicalIssue('i-2', 'In one', { moduleSourceIds: ['mod-a'] }),
    ];
    await insertDiscoveredIds(job.id, 'module', ['mod-a', 'mod-b']);
    await insertDiscoveredIds(
      job.id,
      'issue',
      issues.map((i) => i.sourceId),
    );
    await runCreate(
      job,
      readerFor(issues, {
        listModules: async () => [
          moduleOf('mod-a', 'Checkout', {
            status: 'in_progress',
            leadEmail: leadEmail.toUpperCase(),
            startDate: '2026-01-01',
            targetDate: '2026-02-01',
            description: 'Pay flow',
          }),
          moduleOf('mod-b', 'Search', { leadEmail: outsider, status: 'backlog' }),
        ],
      }),
    );

    const mods = await db
      .select()
      .from(projectModule)
      .where(eq(projectModule.projectId, job.projectId))
      .orderBy(asc(projectModule.position));
    expect(
      mods.map((m) => [m.name, m.status, m.leadUserId, m.startDate, m.targetDate, m.position]),
    ).toEqual([
      ['Checkout', 'in_progress', leadId, '2026-01-01', '2026-02-01', 1000],
      ['Search', 'backlog', null, null, null, 2000],
    ]);
    const links = await db
      .select({ title: issue.title, name: projectModule.name })
      .from(issueModule)
      .innerJoin(issue, eq(issue.id, issueModule.issueId))
      .innerJoin(projectModule, eq(projectModule.id, issueModule.moduleId))
      .where(eq(issue.projectId, job.projectId));
    expect(links.map((l) => `${l.title}:${l.name}`).sort()).toEqual([
      'In both:Checkout',
      'In both:Search',
      'In one:Checkout',
    ]);
  });

  it('a second job reuses milestones and modules by name', async () => {
    const first = await makeJob();
    const second = await makeJob(first.projectId);
    for (const [job, title] of [
      [first, 'First issue'],
      [second, 'Second issue'],
    ] as const) {
      const issues = [
        canonicalIssue('i-1', title, { milestoneSourceId: 'm-1', moduleSourceIds: ['mod-a'] }),
      ];
      await insertDiscoveredIds(job.id, 'milestone', ['m-1']);
      await insertDiscoveredIds(job.id, 'module', ['mod-a']);
      await insertDiscoveredIds(job.id, 'issue', ['i-1']);
      await runCreate(
        job,
        readerFor(issues, {
          listMilestones: async () => [M1],
          listModules: async () => [moduleOf('mod-a', 'Checkout')],
        }),
      );
    }
    expect(
      await db.select().from(milestone).where(eq(milestone.projectId, first.projectId)),
    ).toHaveLength(1);
    expect(
      await db.select().from(projectModule).where(eq(projectModule.projectId, first.projectId)),
    ).toHaveLength(1);
    const made = await db.select().from(issue).where(eq(issue.projectId, first.projectId));
    expect(new Set(made.map((i) => i.milestoneId)).size).toBe(1);
    expect(made).toHaveLength(2);
  });

  it('an empty milestone or module name is stored and matched as (untitled)', async () => {
    const job = await makeJob();
    await insertDiscoveredIds(job.id, 'milestone', ['m-a', 'm-b']);
    await insertDiscoveredIds(job.id, 'module', ['mod-a', 'mod-b']);
    await runCreate(
      job,
      readerFor([], {
        listMilestones: async () => [
          { ...M2, sourceId: 'm-a', title: '' },
          { ...M2, sourceId: 'm-b', title: '  ' },
        ],
        listModules: async () => [moduleOf('mod-a', ''), moduleOf('mod-b', ' ')],
      }),
    );
    const milestones = await db
      .select()
      .from(milestone)
      .where(eq(milestone.projectId, job.projectId));
    const modules = await db
      .select()
      .from(projectModule)
      .where(eq(projectModule.projectId, job.projectId));
    expect(milestones.map((m) => m.title)).toEqual(['(untitled)']);
    expect(modules.map((m) => m.name)).toEqual(['(untitled)']);
  });

  it('an epic issue type keeps is_epic and a reused type keeps its own', async () => {
    const job = await makeJob();
    await db.insert(issueType).values({ projectId: job.projectId, name: 'Story', isEpic: false });
    await db.insert(issueType).values({ projectId: job.projectId, name: 'Saga', isEpic: true });
    const issues = [canonicalIssue('i-1', 'Big one', { typeSourceId: 't-epic' })];
    await insertDiscoveredIds(job.id, 'issue_type', ['t-epic', 't-story', 't-saga']);
    await insertDiscoveredIds(job.id, 'issue', ['i-1']);
    await runCreate(
      job,
      readerFor(issues, {
        listIssueTypes: async () => [
          { sourceId: 't-epic', name: 'Epic', isEpic: true },
          { sourceId: 't-story', name: 'Story', isEpic: true },
          { sourceId: 't-saga', name: 'Saga', isEpic: false },
        ],
      }),
    );
    const types = await db.select().from(issueType).where(eq(issueType.projectId, job.projectId));
    expect(new Map(types.map((t) => [t.name, t.isEpic]))).toEqual(
      new Map([
        ['Epic', true],
        ['Story', false],
        ['Saga', true],
      ]),
    );
  });

  it('start_before and finish_before relations are created', async () => {
    const job = await makeJob();
    const issues = [canonicalIssue('i-1', 'First'), canonicalIssue('i-2', 'Second')];
    await insertDiscoveredIds(job.id, 'issue', ['i-1', 'i-2']);
    const reader = readerFor(
      issues,
      {},
      {
        'i-1': [
          { kind: 'start_before', sourceIssueSourceId: 'i-1', targetIssueSourceId: 'i-2' },
          { kind: 'finish_before', sourceIssueSourceId: 'i-1', targetIssueSourceId: 'i-2' },
        ],
      },
    );
    await runCreate(job, reader);
    await runLink({ ...job, phase: 'link', cursor: {} }, reader);
    const [a] = await db
      .select()
      .from(issue)
      .where(and(eq(issue.projectId, job.projectId), eq(issue.title, 'First')));
    const links = await db.select().from(issueLink).where(eq(issueLink.sourceIssueId, a!.id));
    expect(links.map((l) => l.kind).sort()).toEqual(['finish_before', 'start_before']);
  });

  it('a relation listed only on its target issue is linked in its stated direction', async () => {
    const job = await makeJob();
    const issues = [canonicalIssue('i-1', 'Blocker'), canonicalIssue('i-2', 'Blocked')];
    await insertDiscoveredIds(job.id, 'issue', ['i-1', 'i-2']);
    // i-2 lists blocked_by i-1; i-1 lists nothing.
    const reader = readerFor(
      issues,
      {},
      { 'i-2': [{ kind: 'blocks', sourceIssueSourceId: 'i-1', targetIssueSourceId: 'i-2' }] },
    );
    await runCreate(job, reader);
    await runLink({ ...job, phase: 'link', cursor: {} }, reader);
    const made = await db.select().from(issue).where(eq(issue.projectId, job.projectId));
    const idOf = new Map(made.map((i) => [i.title, i.id]));
    const links = await db
      .select()
      .from(issueLink)
      .where(eq(issueLink.sourceIssueId, idOf.get('Blocker')!));
    expect(links.map((l) => [l.sourceIssueId, l.targetIssueId, l.kind])).toEqual([
      [idOf.get('Blocker')!, idOf.get('Blocked')!, 'blocks'],
    ]);
  });

  it('Link reads the parent through getIssueParentId when the reader has it', async () => {
    const job = await makeJob();
    const issues = [
      canonicalIssue('i-child', 'Child', { parentSourceId: 'i-parent' }),
      canonicalIssue('i-parent', 'Parent'),
    ];
    await insertDiscoveredIds(job.id, 'issue', ['i-child', 'i-parent']);
    await runCreate(job, readerFor(issues));
    const linkReader = readerFor(issues, {
      getIssue: async () => {
        throw new Error('Link must not re-read the whole issue');
      },
      getIssueParentId: async (id) => issues.find((i) => i.sourceId === id)!.parentSourceId,
    });
    await runLink({ ...job, phase: 'link', cursor: {} }, linkReader);
    const made = await db.select().from(issue).where(eq(issue.projectId, job.projectId));
    const byTitle = new Map(made.map((i) => [i.title, i]));
    expect(byTitle.get('Child')!.parentId).toBe(byTitle.get('Parent')!.id);
  });

  it('a reader without listMilestones and listModules imports the rest', async () => {
    const job = await makeJob();
    const issues = [canonicalIssue('i-1', 'Plain')];
    await insertDiscoveredIds(job.id, 'issue', ['i-1']);
    await runCreate(job, readerFor(issues));
    const [made] = await db.select().from(issue).where(eq(issue.projectId, job.projectId));
    expect(made!.milestoneId).toBeNull();
    expect(await db.select().from(issueModule).where(eq(issueModule.issueId, made!.id))).toEqual(
      [],
    );
  });
});
