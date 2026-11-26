import { describe, it, expect } from 'bun:test';
import { randomUUID } from 'node:crypto';
import {
  db,
  workspace,
  team,
  project,
  projectColumn,
  projectDocument,
  projectDocumentMember,
  issue,
  issueAttachment,
  importJob,
  projectMember,
  user,
} from '@repo/db';
import { and, asc, eq } from 'drizzle-orm';
import { getObject } from '@repo/storage';
import {
  createLocalIssueAndRecord,
  insertDiscoveredIds,
  setPageParentIfUnset,
  type ClaimedImportJob,
} from '../../import-store';
import { runAttachments, runCreate, runRewrite } from '../../import-worker';
import { PlaneReader } from '../../plane-adapter';
import type { SourceReader } from '../../reader';
import type { CanonicalPage } from '../../canonical';

interface Job {
  job: ClaimedImportJob;
  creatorId: string;
  projectKey: string;
  columnId: number;
}

async function makeJob(projectId?: number, config: Record<string, unknown> = {}): Promise<Job> {
  const creatorId = randomUUID();
  await db
    .insert(user)
    .values({ id: creatorId, name: 'Importer', email: `${creatorId}@example.test` });
  let pid = projectId;
  let projectKey = '';
  if (pid == null) {
    const [ws] = await db
      .insert(workspace)
      .values({ name: 'Importers' })
      .returning({ id: workspace.id });
    const [teamRow] = await db
      .insert(team)
      .values({ workspaceId: ws!.id, name: 'Importers' })
      .returning({ id: team.id });
    projectKey = randomUUID().slice(0, 8);
    const [projectRow] = await db
      .insert(project)
      .values({ teamId: teamRow!.id, key: projectKey, name: 'Imported' })
      .returning({ id: project.id });
    pid = projectRow!.id;
    await db.insert(projectColumn).values({ projectId: pid, name: 'Backlog', position: 1 });
  }
  const [column] = await db
    .select({ id: projectColumn.id })
    .from(projectColumn)
    .where(eq(projectColumn.projectId, pid));
  const [jobRow] = await db
    .insert(importJob)
    .values({
      projectId: pid,
      createdByUserId: creatorId,
      source: 'plane',
      phase: 'create',
      status: 'paused',
      config,
    })
    .returning({ id: importJob.id });
  return {
    job: {
      id: jobRow!.id,
      projectId: pid,
      source: 'plane',
      phase: 'create',
      status: 'paused',
      config,
      cursor: {},
      attempts: 0,
      credentialCiphertext: null,
      credentialIv: null,
      credentialAuthTag: null,
    },
    creatorId,
    projectKey,
    columnId: column!.id,
  };
}

async function addMember(projectId: number, email: string): Promise<string> {
  const userId = randomUUID();
  await db.insert(user).values({ id: userId, name: email, email });
  await db.insert(projectMember).values({ projectId, userId, role: 'member' });
  return userId;
}

function pageOf(sourceId: string, title: string, extra: Partial<CanonicalPage> = {}) {
  const base: CanonicalPage = {
    sourceId,
    title,
    bodyMarkdown: '',
    parentSourceId: null,
    archivedAt: null,
    ownerEmail: null,
    isPrivate: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-02T00:00:00Z',
  };
  return { ...base, ...extra };
}

function pagesReader(pages: CanonicalPage[]): SourceReader {
  return {
    describeSource: async () => ({ name: 'Source', url: null }),
    listStates: async () => [],
    listLabels: async () => [],
    listCycles: async () => [],
    listCustomFields: async () => [],
    listIssues: async () => ({ items: [], cursor: null }),
    getIssue: async () => {
      throw new Error('no issues');
    },
    listIssueRelations: async () => [],
    listIssueComments: async () => [],
    listIssueAttachments: async () => [],
    listIssueChecklists: async () => [],
    listPages: async () => pages,
    resolveAttachmentDownload: async () => {
      throw new Error('no download');
    },
  };
}

async function importPages(job: ClaimedImportJob, pages: CanonicalPage[]): Promise<void> {
  await insertDiscoveredIds(
    job.id,
    'page',
    pages.map((p) => p.sourceId),
  );
  await runCreate(job, pagesReader(pages));
}

async function docsOf(projectId: number) {
  return db
    .select()
    .from(projectDocument)
    .where(eq(projectDocument.projectId, projectId))
    .orderBy(asc(projectDocument.id));
}

describe('Plane pages', () => {
  it('pages are imported into Docs with their nesting and archived state', async () => {
    const { job, creatorId } = await makeJob();
    const ownerEmail = `owner-${job.id}@example.test`;
    const ownerId = await addMember(job.projectId, ownerEmail);
    await importPages(job, [
      pageOf('pg-old', 'Old notes', {
        parentSourceId: 'pg-guide',
        archivedAt: '2026-02-01T00:00:00Z',
      }),
      pageOf('pg-guide', 'Guide', { parentSourceId: 'pg-root', bodyMarkdown: '# Steps' }),
      pageOf('pg-root', 'Handbook', { bodyMarkdown: 'Hello', ownerEmail }),
      pageOf('pg-mine', 'Mine', { isPrivate: true, ownerEmail: ownerEmail.toUpperCase() }),
      pageOf('pg-lost', 'Nobody', { isPrivate: true, ownerEmail: 'gone@example.test' }),
    ]);

    const docs = await docsOf(job.projectId);
    const byTitle = new Map(docs.map((d) => [d.title, d]));
    const root = byTitle.get('Handbook')!;
    const guide = byTitle.get('Guide')!;
    const old = byTitle.get('Old notes')!;
    expect(docs).toHaveLength(5);
    expect([root.parentId, root.content, root.contentJson, root.ownerUserId]).toEqual([
      null,
      'Hello',
      null,
      ownerId,
    ]);
    expect([guide.parentId, guide.content, guide.ownerUserId]).toEqual([
      root.id,
      '# Steps',
      creatorId,
    ]);
    expect(old.parentId).toBe(guide.id);
    expect(old.archivedAt?.toISOString()).toBe('2026-02-01T00:00:00.000Z');
    expect(root.createdAt.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect([byTitle.get('Mine')!.isPrivate, byTitle.get('Mine')!.ownerUserId]).toEqual([
      true,
      ownerId,
    ]);
    expect([byTitle.get('Nobody')!.isPrivate, byTitle.get('Nobody')!.ownerUserId]).toEqual([
      true,
      creatorId,
    ]);
    const [row] = await db.select().from(importJob).where(eq(importJob.id, job.id));
    expect(row!.phase).toBe('link');
  });

  it('a parent cycle in the source leaves one page at the top', async () => {
    const { job } = await makeJob();
    await importPages(job, [
      pageOf('pg-a', 'A', { parentSourceId: 'pg-b' }),
      pageOf('pg-b', 'B', { parentSourceId: 'pg-a' }),
    ]);
    const docs = await docsOf(job.projectId);
    expect(docs.filter((d) => d.parentId === null)).toHaveLength(1);
  });

  it('a second job reuses pages by title', async () => {
    const first = await makeJob();
    const second = await makeJob(first.job.projectId);
    const pages = [
      pageOf('pg-root', 'Handbook'),
      pageOf('pg-child', 'Guide', { parentSourceId: 'pg-root' }),
      pageOf('pg-other', 'Guide'),
    ];
    await importPages(first.job, pages);
    await importPages(second.job, pages);

    const docs = await docsOf(first.job.projectId);
    expect(docs.map((d) => d.title).sort()).toEqual(['Guide', 'Guide', 'Handbook']);
  });

  it('a hand-written page is never reused, re-parented or used as a parent', async () => {
    const { job } = await makeJob();
    const otherId = await addMember(job.projectId, `other-${job.id}@example.test`);
    const [secret] = await db
      .insert(projectDocument)
      .values({
        projectId: job.projectId,
        title: 'Handbook',
        content: 'mine',
        isPrivate: true,
        ownerUserId: otherId,
      })
      .returning();
    const [notes] = await db
      .insert(projectDocument)
      .values({ projectId: job.projectId, title: 'Notes', content: 'by hand' })
      .returning();
    await importPages(job, [
      pageOf('pg-root', 'Handbook', { bodyMarkdown: 'from Plane' }),
      pageOf('pg-notes', 'Notes', { parentSourceId: 'pg-root' }),
    ]);

    const docs = await docsOf(job.projectId);
    expect(docs).toHaveLength(4);
    const imported = docs.filter((d) => d.id !== secret!.id && d.id !== notes!.id);
    const root = imported.find((d) => d.title === 'Handbook')!;
    expect([root.content, root.isPrivate]).toEqual(['from Plane', false]);
    expect(imported.find((d) => d.title === 'Notes')!.parentId).toBe(root.id);

    await setPageParentIfUnset(job.id, notes!.id, root.id);
    await setPageParentIfUnset(job.id, root.id, secret!.id);
    const after = new Map((await docsOf(job.projectId)).map((d) => [d.id, d]));
    expect([after.get(secret!.id)!.parentId, after.get(secret!.id)!.content]).toEqual([
      null,
      'mine',
    ]);
    expect(after.get(notes!.id)!.parentId).toBeNull();
    expect(after.get(root.id)!.parentId).toBeNull();
  });

  it('an archived page is a parent only of an archived subpage', async () => {
    const { job } = await makeJob();
    await importPages(job, [
      pageOf('pg-old', 'Old', { archivedAt: '2026-02-01T00:00:00Z' }),
      pageOf('pg-live', 'Live', { parentSourceId: 'pg-old' }),
      pageOf('pg-gone', 'Gone', {
        parentSourceId: 'pg-old',
        archivedAt: '2026-02-01T00:00:00Z',
      }),
    ]);
    const byTitle = new Map((await docsOf(job.projectId)).map((d) => [d.title, d]));
    expect(byTitle.get('Live')!.parentId).toBeNull();
    expect(byTitle.get('Gone')!.parentId).toBe(byTitle.get('Old')!.id);
  });

  it('a private subpage is shared with everyone who sees its private parent', async () => {
    const { job } = await makeJob();
    const aliceEmail = `alice-${job.id}@example.test`;
    const bobEmail = `bob-${job.id}@example.test`;
    const aliceId = await addMember(job.projectId, aliceEmail);
    await addMember(job.projectId, bobEmail);
    await importPages(job, [
      pageOf('pg-root', 'Diary', { isPrivate: true, ownerEmail: aliceEmail }),
      pageOf('pg-child', 'Entry', {
        parentSourceId: 'pg-root',
        isPrivate: true,
        ownerEmail: bobEmail,
      }),
    ]);
    const entry = (await docsOf(job.projectId)).find((d) => d.title === 'Entry')!;
    const members = await db
      .select({ userId: projectDocumentMember.userId })
      .from(projectDocumentMember)
      .where(eq(projectDocumentMember.documentId, entry.id));
    expect(members.map((m) => m.userId)).toEqual([aliceId]);
  });

  it('a cross-reference inside a page is rewritten like a comment', async () => {
    const made = await makeJob(undefined, { planeProjectKey: 'ROOMS' });
    await importPages(made.job, [pageOf('pg-1', 'Plan', { bodyMarkdown: 'See ROOMS-7.' })]);
    const issueId = await createLocalIssueAndRecord(made.job.id, 'issue-7', '7', {
      projectId: made.job.projectId,
      columnId: made.columnId,
      cycleId: null,
      parentId: null,
      assigneeUserId: null,
      title: 'Seven',
      description: '',
      priority: null,
      startDate: null,
      dueDate: null,
    });
    const [target] = await db.select().from(issue).where(eq(issue.id, issueId));

    for (let i = 0; i < 6; i++) {
      const [row] = await db.select().from(importJob).where(eq(importJob.id, made.job.id));
      if (row!.phase !== 'link' && row!.phase !== 'rewrite') break;
      await runRewrite({ ...made.job, phase: 'rewrite', cursor: row!.cursor as never });
    }

    const [doc] = await docsOf(made.job.projectId);
    expect(doc!.content).toBe(`See ${made.projectKey}-${target!.sequenceNumber}.`);
  });

  it('Rewrite leaves a page the editor has already saved', async () => {
    const made = await makeJob(undefined, { planeProjectKey: 'ROOMS' });
    await importPages(made.job, [pageOf('pg-1', 'Plan', { bodyMarkdown: 'See ROOMS-7.' })]);
    const [doc] = await docsOf(made.job.projectId);
    const saved = { type: 'doc', content: [] };
    await db
      .update(projectDocument)
      .set({ contentJson: saved })
      .where(eq(projectDocument.id, doc!.id));
    await createLocalIssueAndRecord(made.job.id, 'issue-7', '7', {
      projectId: made.job.projectId,
      columnId: made.columnId,
      cycleId: null,
      parentId: null,
      assigneeUserId: null,
      title: 'Seven',
      description: '',
      priority: null,
      startDate: null,
      dueDate: null,
    });

    await runRewrite({ ...made.job, phase: 'rewrite', cursor: { owner: 'page', lastRecordId: 0 } });

    const [after] = await docsOf(made.job.projectId);
    expect([after!.content, after!.contentJson]).toEqual(['See ROOMS-7.', saved]);
  });
});

const ASSET = '0b6f4c1e-2d3a-4b5c-8d9e-0f1a2b3c4d5e';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

function planeReader(projectId: string): PlaneReader {
  const base = `https://plane.example.test/api/v1/workspaces/acme`;
  const project = `${base}/projects/${projectId}`;
  const page = (results: unknown[]) => ({
    results,
    next_cursor: null,
    next_page_results: false,
  });
  const routes: Record<string, unknown> = {
    [`${project}/work-items/w1/?expand=assignees,labels,state`]: {
      id: 'w1',
      name: 'With a screenshot',
      sequence_id: 1,
      description_html: `<p>Look:</p><image-component src="${ASSET}"></image-component>`,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    [`${project}/work-items/w1/comments/`]: page([]),
    [`${project}/work-items/w1/attachments/`]: [],
    [`${project}/modules/?per_page=100`]: page([]),
    [`${project}/archived-modules/?per_page=100`]: page([]),
    [`${project}/members/`]: [],
    [`${base}/assets/${ASSET}/`]: {
      asset_id: ASSET,
      asset_url: 'https://s3.example.test/shot.png?X-Amz-Signature=abc',
      asset_name: 'image.png',
      asset_type: 'image/png',
    },
  };
  return new PlaneReader(
    { baseUrl: 'https://plane.example.test', workspaceSlug: 'acme', apiKey: 'k' },
    projectId,
    async (url) =>
      url in routes ? Response.json(routes[url]) : new Response('{}', { status: 404 }),
  );
}

describe('Plane inline images', () => {
  it('an inline image is downloaded and the description points at the stored file', async () => {
    const { job } = await makeJob();
    const reader = planeReader('project-1');
    await insertDiscoveredIds(job.id, 'issue', ['w1']);
    await runCreate(job, reader);

    const downloads: string[] = [];
    await runAttachments(
      { ...job, phase: 'attachments', cursor: {} },
      planeReader('project-1'),
      async (url) => {
        downloads.push(url);
        return new Response(PNG, { status: 200 });
      },
    );

    const [made] = await db.select().from(issue).where(eq(issue.projectId, job.projectId));
    const [file] = await db
      .select()
      .from(issueAttachment)
      .where(and(eq(issueAttachment.issueId, made!.id)));
    expect(downloads).toEqual(['https://s3.example.test/shot.png?X-Amz-Signature=abc']);
    expect([file!.filename, file!.contentType]).toEqual([
      `image-${ASSET.slice(0, 8)}.png`,
      'image/png',
    ]);
    const stored = await getObject(file!.s3Key);
    expect(Buffer.from(await new Response(stored.body).arrayBuffer())).toEqual(PNG);
    expect(made!.description).toMatch(/^Look:\n\n!\[image\]\(\/[^)]+\)$/);
    expect(made!.description).not.toContain('import-attachment:');
    expect(made!.description).toContain(file!.publicId);
  });
});
