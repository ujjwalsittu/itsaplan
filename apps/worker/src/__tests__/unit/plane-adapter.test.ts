import { describe, it, expect } from 'bun:test';
import type { PinnedRequestInit } from '@repo/net';
import {
  PlaneReader,
  normalizeStateCategory,
  nextPageCursor,
  rateLimitBackoffMs,
  htmlToMarkdown,
} from '../../plane-adapter';
import { SourceRateLimitedError } from '../../reader';
import { AttachmentRejectedError } from '../../attachment-download';
import { attachmentLink, resolveAttachmentLinks } from '../../inline-attachments';

const ASSET = '0b6f4c1e-2d3a-4b5c-8d9e-0f1a2b3c4d5e';
const ASSET2 = '1c7a5d2f-3e4b-4c6d-9e0f-1a2b3c4d5e6f';

describe('normalizeStateCategory', () => {
  it("maps the British-spelled cancelled to itsaplan's canceled", () => {
    expect(normalizeStateCategory('cancelled')).toBe('canceled');
  });

  it('falls back triage to backlog, which itsaplan has no equivalent for', () => {
    expect(normalizeStateCategory('triage')).toBe('backlog');
  });

  it('passes the shared categories through unchanged', () => {
    expect(normalizeStateCategory('backlog')).toBe('backlog');
    expect(normalizeStateCategory('unstarted')).toBe('unstarted');
    expect(normalizeStateCategory('started')).toBe('started');
    expect(normalizeStateCategory('completed')).toBe('completed');
  });

  it('falls back an unknown group to backlog rather than throwing', () => {
    expect(normalizeStateCategory('something-new')).toBe('backlog');
  });
});

describe('nextPageCursor', () => {
  it('returns null once next_page_results is false, regardless of the cursor string', () => {
    expect(nextPageCursor('100:4:300', false)).toBeNull();
  });

  it('returns the exact next_cursor string when another page remains', () => {
    expect(nextPageCursor('100:3:200', true)).toBe('100:3:200');
  });

  it('returns null on the first page with no results at all', () => {
    expect(nextPageCursor(null, false)).toBeNull();
  });
});

describe('rateLimitBackoffMs', () => {
  it('honors Retry-After over everything else', () => {
    const ms = rateLimitBackoffMs({
      status: 429,
      remaining: '5',
      resetEpochSec: null,
      retryAfterSec: '30',
    });
    expect(ms).toBe(30_000);
  });

  it('falls back to a minute on a 429 with no Retry-After', () => {
    const ms = rateLimitBackoffMs({
      status: 429,
      remaining: '5',
      resetEpochSec: null,
      retryAfterSec: null,
    });
    expect(ms).toBe(60_000);
  });

  it('backs off until x-ratelimit-reset when remaining hits zero', () => {
    const nowMs = 1_000_000;
    const resetEpochSec = String(nowMs / 1000 + 45);
    const ms = rateLimitBackoffMs(
      { status: 200, remaining: '0', resetEpochSec, retryAfterSec: null },
      nowMs,
    );
    expect(ms).toBe(45_000);
  });

  it('does not back off on a normal response with remaining hits left', () => {
    const ms = rateLimitBackoffMs({
      status: 200,
      remaining: '59',
      resetEpochSec: null,
      retryAfterSec: null,
    });
    expect(ms).toBeNull();
  });
});

describe('htmlToMarkdown', () => {
  it('converts a paragraph', () => {
    expect(htmlToMarkdown('<p>Hello world</p>')).toBe('Hello world');
  });

  it('converts bold, italic and inline code', () => {
    expect(htmlToMarkdown('<p><strong>bold</strong> <em>italic</em> <code>x = 1</code></p>')).toBe(
      '**bold** *italic* `x = 1`',
    );
  });

  it('converts a fenced code block without mangling its contents', () => {
    const html = '<pre><code>const x = 1;\nconst y = 2;</code></pre>';
    expect(htmlToMarkdown(html)).toBe('```\nconst x = 1;\nconst y = 2;\n```');
  });

  it('converts a link', () => {
    expect(htmlToMarkdown('<p><a href="https://example.com">example</a></p>')).toBe(
      '[example](https://example.com)',
    );
  });

  it('converts an unordered list', () => {
    expect(htmlToMarkdown('<ul><li>one</li><li>two</li></ul>')).toBe('- one\n- two');
  });

  it('converts a Tiptap task list using data-checked', () => {
    const html =
      '<ul data-type="taskList"><li data-checked="true">done</li><li data-checked="false">todo</li></ul>';
    expect(htmlToMarkdown(html)).toBe('- [x] done\n- [ ] todo');
  });

  it('converts a heading', () => {
    expect(htmlToMarkdown('<h2>Section</h2>')).toBe('## Section');
  });

  it('decodes HTML entities', () => {
    expect(htmlToMarkdown('<p>Tom &amp; Jerry, a &quot;classic&quot;&nbsp;show</p>')).toBe(
      'Tom & Jerry, a "classic" show',
    );
  });

  it('strips nested tag fragments', () => {
    expect(htmlToMarkdown('<p><scr<script>ipt>x</p>')).not.toMatch(/<script/i);
  });

  it('decodes entities once', () => {
    expect(htmlToMarkdown('<p>&amp;lt;b&amp;gt;</p>')).toBe('&lt;b&gt;');
  });

  it('keeps an inline image as a link to the attachment it becomes', () => {
    const html = `<p>See</p><image-component src="${ASSET}" status="uploaded" alignment="left"></image-component>`;
    expect(htmlToMarkdown(html)).toBe(`See\n\n![image](${attachmentLink(`inline:${ASSET}`)})`);
  });

  it('keeps an <img> of a Plane asset as an attachment link, and another <img> as is', () => {
    const html =
      `<img alt="shot" src="https://plane.example.test/api/assets/v2/workspaces/acme/projects/project-1/${ASSET}/">` +
      '<img src="https://cdn.example.test/a.png">';
    expect(htmlToMarkdown(html)).toBe(
      `![shot](${attachmentLink(`inline:${ASSET}`)})![](https://cdn.example.test/a.png)`,
    );
  });

  it('escapes "]" and "\\" in an image label, so the link still resolves', () => {
    const html = `<image-component src="${ASSET}" alt="a]b\\c"></image-component>`;
    const markdown = htmlToMarkdown(html);
    expect(markdown).toBe(`![a\\]b\\\\c](${attachmentLink(`inline:${ASSET}`)})`);
    expect(resolveAttachmentLinks(markdown, () => '/files/1')).toBe('![a\\]b\\\\c](/files/1)');
  });

  it('writes an inline image with the link a caller gives', () => {
    const html = `<image-component src="${ASSET}"></image-component>`;
    expect(htmlToMarkdown(html, (id) => `https://plane.test/${id}`)).toBe(
      `![image](https://plane.test/${ASSET})`,
    );
  });

  it('returns an empty string for empty input', () => {
    expect(htmlToMarkdown('')).toBe('');
  });
});

interface SentRequest {
  url: string;
  init: PinnedRequestInit | undefined;
}

function readerAnswering(
  response: Response,
  sent: SentRequest[] = [],
  baseUrl = 'https://plane.example.test/',
): PlaneReader {
  const credential = { baseUrl, workspaceSlug: 'acme', apiKey: 'plane-api-key' };
  return new PlaneReader(credential, 'project-1', async (url, init) => {
    sent.push({ url, init });
    return response;
  });
}

describe('PlaneReader', () => {
  it("names the project and links its work items in Plane's app", async () => {
    const sent: SentRequest[] = [];
    const reader = readerAnswering(Response.json({ id: 'project-1', name: 'Website' }), sent);
    expect(await reader.describeSource()).toEqual({
      name: 'Website',
      url: 'https://plane.example.test/acme/projects/project-1/issues/',
    });
    expect(sent[0]!.url).toBe(
      'https://plane.example.test/api/v1/workspaces/acme/projects/project-1/',
    );
  });

  it("links a Plane Cloud project in the cloud's app, not its API host", async () => {
    const reader = readerAnswering(
      Response.json({ id: 'project-1', name: 'Website' }),
      [],
      'https://api.plane.so',
    );
    expect((await reader.describeSource()).url).toBe(
      'https://app.plane.so/acme/projects/project-1/issues/',
    );
  });

  it('sends the API key to the project-scoped Plane endpoint', async () => {
    const sent: SentRequest[] = [];
    const reader = readerAnswering(
      Response.json({ results: [], next_cursor: null, next_page_results: false }),
      sent,
    );
    expect(await reader.listStates()).toEqual([]);
    expect(sent).toEqual([
      {
        url: 'https://plane.example.test/api/v1/workspaces/acme/projects/project-1/states/',
        init: {
          headers: { 'X-Api-Key': 'plane-api-key' },
          timeoutMs: 15_000,
          maxBytes: 32 * 1024 * 1024,
        },
      },
    ]);
  });

  it('throws the source-neutral rate-limit error on a 429', async () => {
    const reader = readerAnswering(
      new Response('', { status: 429, headers: { 'retry-after': '30' } }),
    );
    const error = await reader.listStates().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SourceRateLimitedError);
    expect((error as SourceRateLimitedError).retryAfterMs).toBe(30_000);
    expect((error as Error).message).toBe('Plane rate limit reached');
  });

  it('throws it when the remaining budget reaches zero on a 200', async () => {
    const reader = readerAnswering(
      Response.json(
        { results: [], next_cursor: null, next_page_results: false },
        { headers: { 'x-ratelimit-remaining': '0' } },
      ),
    );
    await expect(reader.listStates()).rejects.toBeInstanceOf(SourceRateLimitedError);
  });

  it('resolves an attachment to the redirect target, with no Plane credential attached', async () => {
    const sent: SentRequest[] = [];
    const target = 'https://s3.example.test/bucket/report.pdf?X-Amz-Signature=abc';
    const reader = readerAnswering(
      new Response(null, { status: 302, headers: { location: target } }),
      sent,
    );
    expect(await reader.resolveAttachmentDownload('issue-1', 'att-1')).toStrictEqual({
      url: target,
    });
    expect(sent[0]!.url).toBe(
      'https://plane.example.test/api/v1/workspaces/acme/projects/project-1/work-items/issue-1/attachments/att-1/',
    );
  });

  it('refuses an attachment resolve that did not redirect', async () => {
    const reader = readerAnswering(new Response('{}', { status: 200 }));
    await expect(reader.resolveAttachmentDownload('issue-1', 'att-1')).rejects.toThrow(
      'Plane attachment resolve did not redirect: GET /work-items/issue-1/attachments/att-1/ -> HTTP 200',
    );
  });
});

const BASE = 'https://plane.example.test/api/v1/workspaces/acme/projects/project-1';

// Answers each request from a path -> body table; an absent path is a 404.
function readerWithRoutes(routes: Record<string, unknown>, seen: string[] = []): PlaneReader {
  const credential = {
    baseUrl: 'https://plane.example.test',
    workspaceSlug: 'acme',
    apiKey: 'plane-api-key',
  };
  return new PlaneReader(credential, 'project-1', async (url) => {
    const path = url.slice(BASE.length);
    seen.push(path);
    return path in routes ? Response.json(routes[path]) : new Response('{}', { status: 404 });
  });
}

function page(results: unknown[], next: string | null = null) {
  return { results, next_cursor: next, next_page_results: next !== null };
}

const MEMBERS = [
  { id: 'u1', email: 'ann@example.test' },
  { id: 'u2', email: 'bob@example.test' },
];

describe('PlaneReader fork reads', () => {
  it('walks every milestone page', async () => {
    const reader = readerWithRoutes({
      '/milestones?per_page=100': page(
        [{ id: 'm1', title: 'Alpha', target_date: '2026-03-01' }],
        '100:1:0',
      ),
      '/milestones?per_page=100&cursor=100%3A1%3A0': page([
        { id: 'm2', title: 'Beta', description: 'second', target_date: null },
      ]),
    });
    expect(await reader.listMilestones()).toEqual([
      { sourceId: 'm1', title: 'Alpha', description: '', targetDate: '2026-03-01' },
      { sourceId: 'm2', title: 'Beta', description: 'second', targetDate: null },
    ]);
  });

  it('fails a list that keeps answering with another page after 200 pages', async () => {
    const seen: string[] = [];
    const credential = {
      baseUrl: 'https://plane.example.test',
      workspaceSlug: 'acme',
      apiKey: 'k',
    };
    const reader = new PlaneReader(credential, 'project-1', async (url) => {
      seen.push(url);
      return Response.json(page([{ id: 'm', title: 'Loop' }], `100:${seen.length}:0`));
    });
    await expect(reader.listMilestones()).rejects.toThrow(
      'Plane list /milestones has more than 200 pages',
    );
    expect(seen).toHaveLength(200);
  });

  it('reads a list of exactly 200 pages', async () => {
    const credential = {
      baseUrl: 'https://plane.example.test',
      workspaceSlug: 'acme',
      apiKey: 'k',
    };
    let calls = 0;
    const reader = new PlaneReader(credential, 'project-1', async () => {
      calls++;
      const next = calls < 200 ? `100:${calls}:0` : null;
      return Response.json(page([{ id: `m${calls}`, title: 'M' }], next));
    });
    expect(await reader.listMilestones()).toHaveLength(200);
  });

  it('lists issues without reading any module', async () => {
    const seen: string[] = [];
    const reader = readerWithRoutes(
      {
        '/work-items/?per_page=100&expand=assignees,labels,state': page([
          { id: 'i1', name: 'One', sequence_id: 1, created_at: 'c', updated_at: 'u' },
        ]),
        '/modules/?per_page=100': page([{ id: 'a', name: 'A' }]),
        '/archived-modules/?per_page=100': page([]),
        '/modules/a/module-issues/?per_page=100': page([{ id: 'i1' }]),
      },
      seen,
    );
    const listed = await reader.listIssues(null);
    expect(listed.items.map((i) => i.sourceId)).toEqual(['i1']);
    expect(seen.filter((path) => path.includes('modules'))).toEqual([]);
  });

  it('answers nothing for the fork-only endpoints of an upstream Plane', async () => {
    const reader = readerWithRoutes({});
    expect(await reader.listMilestones()).toEqual([]);
    expect(await reader.listIssueTypes()).toEqual([]);
    expect(await reader.listCustomFields()).toEqual([]);
    expect(await reader.listIssueWorklogs('i1')).toEqual([]);
  });

  it('still fails on another error status', async () => {
    const credential = {
      baseUrl: 'https://plane.example.test',
      workspaceSlug: 'acme',
      apiKey: 'k',
    };
    const reader = new PlaneReader(
      credential,
      'project-1',
      async () => new Response('', { status: 500 }),
    );
    await expect(reader.listMilestones()).rejects.toThrow('HTTP 500');
  });

  it('reads work item types with the epic flag', async () => {
    const reader = readerWithRoutes({
      '/work-item-types': [
        { id: 't1', name: 'Epic', is_epic: true },
        { id: 't2', name: 'Task', is_epic: false },
      ],
    });
    expect(await reader.listIssueTypes()).toEqual([
      { sourceId: 't1', name: 'Epic', isEpic: true },
      { sourceId: 't2', name: 'Task', isEpic: false },
    ]);
  });

  it('maps module statuses and the lead, archived modules included', async () => {
    const reader = readerWithRoutes({
      '/members/': MEMBERS,
      '/modules/?per_page=100': page([
        {
          id: 'a',
          name: 'A',
          status: 'in-progress',
          lead: 'u1',
          start_date: '2026-01-01',
          target_date: '2026-02-01',
        },
      ]),
      '/archived-modules/?per_page=100': page([
        { id: 'b', name: 'B', status: 'cancelled', lead: 'nobody', description: 'old' },
      ]),
    });
    expect(await reader.listModules()).toEqual([
      {
        sourceId: 'a',
        name: 'A',
        description: '',
        status: 'in_progress',
        leadEmail: 'ann@example.test',
        startDate: '2026-01-01',
        targetDate: '2026-02-01',
      },
      {
        sourceId: 'b',
        name: 'B',
        description: 'old',
        status: 'canceled',
        leadEmail: null,
        startDate: null,
        targetDate: null,
      },
    ]);
  });

  it('puts type, milestone and module ids on an issue, walking modules once', async () => {
    const seen: string[] = [];
    const item = (id: string) => ({
      id,
      name: id,
      sequence_id: 1,
      description_html: '',
      state: 's',
      type_id: 't1',
      milestone_id: 'm1',
      created_at: 'c',
      updated_at: 'u',
    });
    const reader = readerWithRoutes(
      {
        '/modules/?per_page=100': page([{ id: 'a', name: 'A' }]),
        '/archived-modules/?per_page=100': page([{ id: 'b', name: 'B' }]),
        '/modules/a/module-issues/?per_page=100': page([item('i1'), item('i2')]),
        '/modules/b/module-issues/?per_page=100': page([item('i1')]),
        '/work-items/i1/?expand=assignees,labels,state': item('i1'),
        '/work-items/i2/?expand=assignees,labels,state': item('i2'),
      },
      seen,
    );
    const i1 = await reader.getIssue('i1');
    const i2 = await reader.getIssue('i2');
    expect(i1.moduleSourceIds).toEqual(['a', 'b']);
    expect(i2.moduleSourceIds).toEqual(['a']);
    expect(i1.typeSourceId).toBe('t1');
    expect(i1.milestoneSourceId).toBe('m1');
    expect(seen.filter((p) => p.startsWith('/modules/a/module-issues'))).toHaveLength(1);
  });

  it('maps a work log', async () => {
    const reader = readerWithRoutes({
      '/members/': MEMBERS,
      '/work-items/i1/worklogs': [
        {
          id: 'w1',
          duration: 90,
          description: 'fix',
          logged_by: 'u2',
          created_at: '2026-04-05T10:00:00Z',
        },
        {
          id: 'w2',
          duration: 5,
          description: '',
          logged_by: 'x',
          created_at: '2026-04-06T10:00:00Z',
        },
      ],
    });
    expect(await reader.listIssueWorklogs('i1')).toEqual([
      {
        sourceId: 'w1',
        authorEmail: 'bob@example.test',
        minutes: 90,
        spentOn: '2026-04-05',
        note: 'fix',
      },
      { sourceId: 'w2', authorEmail: null, minutes: 5, spentOn: '2026-04-06', note: null },
    ]);
  });

  it('maps relations, swapping the after and blocked_by kinds', async () => {
    const reader = readerWithRoutes({
      '/work-items/x/relations/': {
        blocking: [{ issue_id: 'a' }],
        blocked_by: ['b'],
        duplicate: [],
        relates_to: [{ issue_id: 'c' }],
        start_before: [{ issue_id: 'd' }],
        start_after: [{ issue_id: 'e' }],
        finish_before: [{ issue_id: 'f' }],
        finish_after: [{ issue_id: 'g' }],
      },
    });
    expect(await reader.listIssueRelations('x')).toEqual([
      { kind: 'blocks', sourceIssueSourceId: 'x', targetIssueSourceId: 'a' },
      { kind: 'blocks', sourceIssueSourceId: 'b', targetIssueSourceId: 'x' },
      { kind: 'relates', sourceIssueSourceId: 'x', targetIssueSourceId: 'c' },
      { kind: 'start_before', sourceIssueSourceId: 'x', targetIssueSourceId: 'd' },
      { kind: 'start_before', sourceIssueSourceId: 'e', targetIssueSourceId: 'x' },
      { kind: 'finish_before', sourceIssueSourceId: 'x', targetIssueSourceId: 'f' },
      { kind: 'finish_before', sourceIssueSourceId: 'g', targetIssueSourceId: 'x' },
    ]);
  });
});

const PROPS = [
  {
    id: 'p-text',
    name: 'Text',
    property_type: 'TEXT',
    settings: { display_format: 'single-line' },
  },
  {
    id: 'p-md',
    name: 'Notes',
    display_name: 'Long notes',
    property_type: 'TEXT',
    settings: { display_format: 'multi-line' },
  },
  { id: 'p-num', name: 'Num', property_type: 'DECIMAL' },
  { id: 'p-bool', name: 'Bool', property_type: 'BOOLEAN' },
  { id: 'p-date', name: 'Date', property_type: 'DATETIME' },
  { id: 'p-url', name: 'Url', property_type: 'URL' },
  { id: 'p-mail', name: 'Mail', property_type: 'EMAIL' },
  {
    id: 'p-sel',
    name: 'Sel',
    property_type: 'OPTION',
    options: [
      { id: 'o2', name: 'Two', sort_order: 2 },
      { id: 'o1', name: 'One', sort_order: 1 },
    ],
  },
  {
    id: 'p-multi',
    name: 'Multi',
    property_type: 'OPTION',
    is_multi: true,
    options: [
      { id: 'm1', name: 'Red', sort_order: 1 },
      { id: 'm2', name: 'Blue', sort_order: 2 },
      { id: 'm3', name: 'Retired', sort_order: 3, is_active: false },
    ],
  },
  { id: 'p-user', name: 'Owner', property_type: 'RELATION', relation_type: 'USER' },
  { id: 'p-issue', name: 'Link', property_type: 'RELATION', relation_type: 'ISSUE' },
  { id: 'p-file', name: 'File', property_type: 'FILE' },
];

const V = (id: string) => `/work-items/i1/work-item-properties/${id}/values`;

describe('PlaneReader custom fields', () => {
  const routes = {
    '/work-item-properties': PROPS,
    '/members/': MEMBERS,
  };

  it('maps every property type and skips issue relations, files and retired options', async () => {
    const seen: string[] = [];
    const fields = await readerWithRoutes(routes, seen).listCustomFields();
    expect(seen).toEqual(['/work-item-properties']);
    expect(fields.map((f) => [f.sourceId, f.name, f.fieldType, f.options])).toEqual([
      ['p-text', 'Text', 'text', []],
      ['p-md', 'Long notes', 'markdown', []],
      ['p-num', 'Num', 'number', []],
      ['p-bool', 'Bool', 'boolean', []],
      ['p-date', 'Date', 'date', []],
      ['p-url', 'Url', 'url', []],
      ['p-mail', 'Mail', 'text', []],
      ['p-sel', 'Sel', 'select', ['One', 'Two']],
      ['p-multi', 'Multi', 'multi_select', ['Red', 'Blue']],
      ['p-user', 'Owner', 'member', []],
    ]);
  });

  it('reads values only for listed properties, and a 404 is no value', async () => {
    const seen: string[] = [];
    const issue = {
      id: 'i1',
      name: 'i1',
      sequence_id: 1,
      description_html: '',
      created_at: 'c',
      updated_at: 'u',
    };
    const reader = readerWithRoutes(
      {
        ...routes,
        '/modules/?per_page=100': page([]),
        '/archived-modules/?per_page=100': page([]),
        '/work-items/i1/?expand=assignees,labels,state': issue,
        [V('p-text')]: { value: 'hello', value_type: 'text' },
        [V('p-md')]: { value: '# hi', value_type: 'text' },
        [V('p-num')]: { value: '3.5', value_type: 'decimal' },
        [V('p-bool')]: { value: false, value_type: 'boolean' },
        [V('p-date')]: { value: '2026-05-06T12:00:00+00:00', value_type: 'datetime' },
        [V('p-url')]: { value: 'https://x.test', value_type: 'text' },
        [V('p-sel')]: { value: 'o1', value_type: 'option' },
        [V('p-multi')]: [
          { value: 'm2', value_type: 'option' },
          { value: 'm1', value_type: 'option' },
        ],
        [V('p-user')]: { value: 'u2', value_type: 'uuid' },
      },
      seen,
    );
    const { customFields } = await reader.getIssue('i1');
    expect(customFields).toEqual([
      { fieldSourceId: 'p-text', value: 'hello' },
      { fieldSourceId: 'p-md', value: '# hi' },
      { fieldSourceId: 'p-num', value: 3.5 },
      { fieldSourceId: 'p-bool', value: false },
      { fieldSourceId: 'p-date', value: '2026-05-06' },
      { fieldSourceId: 'p-url', value: 'https://x.test' },
      { fieldSourceId: 'p-sel', value: 'One' },
      { fieldSourceId: 'p-multi', value: ['Blue', 'Red'] },
      { fieldSourceId: 'p-user', value: 'bob@example.test' },
    ]);
    expect(seen).not.toContain(V('p-issue'));
    expect(seen).not.toContain(V('p-file'));
  });

  it('reads the parent without reading values', async () => {
    const seen: string[] = [];
    const reader = readerWithRoutes(
      {
        ...routes,
        '/work-items/i1/?expand=assignees,labels,state': {
          id: 'i1',
          sequence_id: 1,
          description_html: '',
          parent: 'i0',
          created_at: 'c',
          updated_at: 'u',
        },
      },
      seen,
    );
    expect(await reader.getIssueParentId('i1')).toBe('i0');
    expect(seen).toEqual(['/work-items/i1/?expand=assignees,labels,state']);
  });
});

describe('PlaneReader inline images', () => {
  const issue = {
    id: 'i1',
    name: 'i1',
    sequence_id: 1,
    description_html: `<image-component src="${ASSET}"></image-component><image-component src="${ASSET}"></image-component>`,
    created_at: 'c',
    updated_at: 'u',
  };
  const routes = {
    '/work-items/i1/?expand=assignees,labels,state': issue,
    '/work-items/i1/attachments/': [
      { id: 'att-1', attributes: { name: 'report.pdf', type: 'application/pdf', size: 10 } },
    ],
    '/work-items/i1/comments/': page([
      {
        id: 'c1',
        comment_html: `<image-component src="${ASSET2}"></image-component><image-component src="${ASSET}"></image-component>`,
        created_by: 'u1',
        created_at: 'c',
      },
    ]),
  };

  it('lists each inline image of the description and the comments once', async () => {
    const attachments = await readerWithRoutes(routes).listIssueAttachments('i1');
    expect(attachments).toEqual([
      { sourceId: 'att-1', filename: 'report.pdf', contentType: 'application/pdf', sizeBytes: 10 },
      {
        sourceId: `inline:${ASSET}`,
        filename: `image-${ASSET.slice(0, 8)}`,
        contentType: '',
        sizeBytes: 0,
      },
      {
        sourceId: `inline:${ASSET2}`,
        filename: `image-${ASSET2.slice(0, 8)}`,
        contentType: '',
        sizeBytes: 0,
      },
    ]);
  });

  it('reads the work item and comments once when Create also reads them', async () => {
    const seen: string[] = [];
    const reader = readerWithRoutes(
      {
        ...routes,
        '/work-item-properties': [],
        '/modules/?per_page=100': page([]),
        '/archived-modules/?per_page=100': page([]),
        '/members/': MEMBERS,
      },
      seen,
    );
    await reader.getIssue('i1');
    await reader.listIssueComments('i1');
    await reader.listIssueAttachments('i1');
    expect(seen.filter((p) => p.startsWith('/work-items/i1/?'))).toHaveLength(1);
    expect(seen.filter((p) => p === '/work-items/i1/comments/')).toHaveLength(1);
  });

  it('resolves an inline image through the workspace assets endpoint', async () => {
    const sent: string[] = [];
    const credential = {
      baseUrl: 'https://plane.example.test',
      workspaceSlug: 'acme',
      apiKey: 'k',
    };
    const reader = new PlaneReader(credential, 'project-1', async (url) => {
      sent.push(url);
      return Response.json({
        asset_id: ASSET,
        asset_url: 'https://s3.example.test/shot.png?X-Amz-Signature=abc',
        asset_name: 'Screenshot 1.png',
        asset_type: 'image/png',
      });
    });
    expect(await reader.resolveAttachmentDownload('i1', `inline:${ASSET}`)).toStrictEqual({
      url: 'https://s3.example.test/shot.png?X-Amz-Signature=abc',
      filename: `image-${ASSET.slice(0, 8)}.png`,
      contentType: 'image/png',
    });
    expect(sent).toEqual([`https://plane.example.test/api/v1/workspaces/acme/assets/${ASSET}/`]);
  });

  it('skips an inline image whose resolve names no address', async () => {
    const credential = {
      baseUrl: 'https://plane.example.test',
      workspaceSlug: 'acme',
      apiKey: 'k',
    };
    const reader = new PlaneReader(credential, 'project-1', async () =>
      Response.json({ asset_id: ASSET, asset_name: 'a.png', asset_type: 'image/png' }),
    );
    await expect(reader.resolveAttachmentDownload('i1', `inline:${ASSET}`)).rejects.toBeInstanceOf(
      AttachmentRejectedError,
    );
  });

  it('skips an inline image the assets endpoint refuses', async () => {
    for (const status of [400, 403, 404]) {
      const credential = {
        baseUrl: 'https://plane.example.test',
        workspaceSlug: 'acme',
        apiKey: 'k',
      };
      const reader = new PlaneReader(
        credential,
        'project-1',
        async () => new Response('{}', { status }),
      );
      await expect(
        reader.resolveAttachmentDownload('i1', `inline:${ASSET}`),
      ).rejects.toBeInstanceOf(AttachmentRejectedError);
    }
  });
});

describe('PlaneReader pages', () => {
  it('reads active and archived pages with their owner and nesting', async () => {
    const reader = readerWithRoutes({
      '/members/': MEMBERS,
      '/pages?per_page=100': page([
        {
          id: 'pg-1',
          name: 'Handbook',
          description_html: `<p>Hello</p><image-component src="${ASSET}"></image-component>`,
          parent_id: null,
          archived_at: null,
          owned_by: 'u1',
          access: 0,
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-02T00:00:00Z',
        },
      ]),
      '/pages?archived=true&per_page=100': page([
        {
          id: 'pg-2',
          name: 'Old notes',
          description_html: '',
          parent_id: 'pg-1',
          archived_at: '2026-02-01T00:00:00Z',
          owned_by: 'u9',
          access: 1,
          created_at: '2026-01-03T00:00:00Z',
          updated_at: '2026-01-04T00:00:00Z',
        },
      ]),
    });
    expect(await reader.listPages()).toEqual([
      {
        sourceId: 'pg-1',
        title: 'Handbook',
        bodyMarkdown: `Hello\n\n![image](https://plane.example.test/api/assets/v2/workspaces/acme/projects/project-1/${ASSET}/)`,
        parentSourceId: null,
        archivedAt: null,
        ownerEmail: 'ann@example.test',
        isPrivate: false,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-02T00:00:00Z',
      },
      {
        sourceId: 'pg-2',
        title: 'Old notes',
        bodyMarkdown: '',
        parentSourceId: 'pg-1',
        archivedAt: '2026-02-01T00:00:00Z',
        ownerEmail: null,
        isPrivate: true,
        createdAt: '2026-01-03T00:00:00Z',
        updatedAt: '2026-01-04T00:00:00Z',
      },
    ]);
  });

  it('answers no pages for an upstream Plane', async () => {
    expect(await readerWithRoutes({ '/members/': MEMBERS }).listPages()).toEqual([]);
  });
});
