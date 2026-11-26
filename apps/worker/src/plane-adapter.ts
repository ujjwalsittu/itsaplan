import { pinnedFetch } from '@repo/net';
import { AttachmentRejectedError } from './attachment-download';
import { attachmentLink } from './inline-attachments';
import {
  SourceRateLimitedError,
  type AttachmentDownload,
  type Page,
  type SourceProject,
  type SourceReader,
} from './reader';
import type {
  CanonicalState,
  CanonicalStateCategory,
  CanonicalLabel,
  CanonicalCycle,
  CanonicalCustomField,
  CanonicalChecklist,
  CanonicalCustomFieldType,
  CanonicalCustomFieldValue,
  CanonicalIssue,
  CanonicalIssueType,
  CanonicalMilestone,
  CanonicalModule,
  CanonicalModuleStatus,
  CanonicalRelation,
  CanonicalComment,
  CanonicalAttachment,
  CanonicalWorklog,
  CanonicalPage,
} from './canonical';

// The concrete SourceReader for Plane (docs/dev/plane-import-source-notes.md is
// the spec this file follows). Base URL, workspace slug and API key come from
// the operator's own decrypted credential (import-store.ts), never from env —
// this has to work against any self-hosted instance, not one fixed one.

export interface PlaneCredential {
  baseUrl: string;
  workspaceSlug: string;
  apiKey: string;
}

const PER_PAGE = 100;
// A source that keeps answering with another page, or with an endless body, fails the
// tick instead of holding the worker.
const MAX_PAGES = 200;
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;

// A 404 on an endpoint only the Plane fork has (milestones, work item types,
// properties, work logs) means an upstream Plane. Those reads catch it and
// answer nothing; anywhere else it fails like any other error.
export class PlaneNotFoundError extends Error {}

// Plane's GroupEnum uses British spelling ('cancelled') and adds 'triage',
// which itsaplan's project_column.state_type has no equivalent for.
const STATE_CATEGORY_MAP: Record<string, CanonicalStateCategory> = {
  backlog: 'backlog',
  unstarted: 'unstarted',
  started: 'started',
  completed: 'completed',
  cancelled: 'canceled',
  triage: 'backlog',
};

export function normalizeStateCategory(planeGroup: string): CanonicalStateCategory {
  return STATE_CATEGORY_MAP[planeGroup] ?? 'backlog';
}

// Plane's WorkItemRelationTypeEnum. The `_after` and `blocked_by` kinds are the
// stored kind read from the other issue, so their rows swap source and target.
const RELATION_KIND_MAP: Record<string, { kind: CanonicalRelation['kind']; swap: boolean }> = {
  blocking: { kind: 'blocks', swap: false },
  blocked_by: { kind: 'blocks', swap: true },
  duplicate: { kind: 'duplicates', swap: false },
  relates_to: { kind: 'relates', swap: false },
  start_before: { kind: 'start_before', swap: false },
  start_after: { kind: 'start_before', swap: true },
  finish_before: { kind: 'finish_before', swap: false },
  finish_after: { kind: 'finish_before', swap: true },
};

const MODULE_STATUS_MAP: Record<string, CanonicalModuleStatus> = {
  backlog: 'backlog',
  planned: 'planned',
  'in-progress': 'in_progress',
  paused: 'paused',
  completed: 'completed',
  cancelled: 'canceled',
};

// RELATION/ISSUE and FILE have no counterpart and are left out.
type PlaneProperty = {
  id: string;
  name: string;
  display_name?: string | null;
  property_type: string;
  relation_type?: string | null;
  is_multi?: boolean;
  is_active?: boolean;
  settings?: { display_format?: string } | null;
  options?: PlaneOption[];
};

interface PlaneOption {
  id: string;
  name: string;
  sort_order?: number;
  is_active?: boolean;
}

interface PlaneModule {
  id: string;
  name: string;
  description?: string | null;
  status?: string | null;
  lead?: string | null;
  start_date?: string | null;
  target_date?: string | null;
}

function fieldTypeOf(p: PlaneProperty): CanonicalCustomFieldType | null {
  switch (p.property_type) {
    case 'TEXT':
      return p.settings?.display_format === 'multi-line' ? 'markdown' : 'text';
    case 'EMAIL':
      return 'text';
    case 'URL':
      return 'url';
    case 'DECIMAL':
      return 'number';
    case 'BOOLEAN':
      return 'boolean';
    case 'DATETIME':
      return 'date';
    case 'OPTION':
      return p.is_multi ? 'multi_select' : 'select';
    case 'RELATION':
      return p.relation_type === 'USER' ? 'member' : null;
    default:
      return null;
  }
}

// Whether next_page_results says there is another page to fetch — the only
// correct loop-termination signal (not "fewer than per_page came back", not
// "cursor unchanged"). Isolated as a pure function because getting this wrong
// silently drops results with no error (confirmed live, see the notes file).
export function nextPageCursor(nextCursor: string | null, hasNextPage: boolean): string | null {
  return hasNextPage ? nextCursor : null;
}

// x-ratelimit-remaining / x-ratelimit-reset are on every response; a 429 was
// never observed live, so Retry-After on it is handled but unconfirmed. Pure
// so the three trigger conditions (Retry-After, 429, remaining-hits-zero) are
// each unit-testable without a network call.
export function rateLimitBackoffMs(
  headers: {
    status: number;
    remaining: string | null;
    resetEpochSec: string | null;
    retryAfterSec: string | null;
  },
  nowMs = Date.now(),
): number | null {
  if (headers.retryAfterSec) return Math.max(1, Number(headers.retryAfterSec)) * 1000;
  if (headers.status === 429) return 60_000;
  if (headers.remaining === '0') {
    if (headers.resetEpochSec) {
      return Math.max(1000, Number(headers.resetEpochSec) * 1000 - nowMs);
    }
    return 60_000;
  }
  return null;
}

// Minimal HTML-to-markdown conversion for description_html (Tiptap-flavored
// markup, confirmed live — see "Descriptions" in the notes file). No
// HTML-to-markdown library is already a dependency anywhere in the monorepo
// (marked is markdown-to-HTML; tiptap-markdown needs a browser editor
// instance), so this is a small tag-by-tag pass rather than a new dependency
// for one conversion. Best-effort: nested structures beyond one level (a list
// inside a blockquote, say) are not guaranteed to round-trip perfectly.
export function htmlToMarkdown(
  html: string,
  imageLink: (assetId: string) => string = inlineImageLink,
): string {
  if (!html) return '';
  let out = html;

  // Fenced code blocks first, so their content is not touched by the inline
  // and entity passes below.
  out = out.replace(
    /<pre[^>]*><code[^>]*>([\s\S]*?)<\/code><\/pre>/gi,
    (_m, body: string) => `\n\`\`\`\n${decodeEntities(stripTags(body))}\n\`\`\`\n`,
  );
  out = out.replace(
    /<code[^>]*>([\s\S]*?)<\/code>/gi,
    (_m, body: string) => `\`${stripTags(body)}\``,
  );

  // Tiptap's image node is a block; its src is the asset id, or a URL.
  out = out.replace(/<image-component\b[^>]*>(?:\s*<\/image-component>)?/gi, (tag) => {
    const src = attr(tag, 'src');
    const alt = altText(attr(tag, 'alt'));
    if (!src) return '';
    return UUID.test(src) ? `\n![${alt || 'image'}](${imageLink(src)})\n` : `\n![${alt}](${src})\n`;
  });
  out = out.replace(/<img\b[^>]*>/gi, (tag) => {
    const src = attr(tag, 'src');
    const alt = altText(attr(tag, 'alt'));
    const asset = assetIdOfUrl(src);
    return asset ? `![${alt || 'image'}](${imageLink(asset)})` : `![${alt}](${src})`;
  });
  out = out.replace(
    /<a[^>]*\bhref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi,
    (_m, href: string, text: string) => `[${stripTags(text)}](${href})`,
  );

  out = out.replace(
    /<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi,
    (_m, _tag, text: string) => `**${text}**`,
  );
  out = out.replace(/<(em|i)[^>]*>([\s\S]*?)<\/\1>/gi, (_m, _tag, text: string) => `*${text}*`);

  // Task-list items (Tiptap: <li data-checked="true|false">) before plain
  // list items, so the checkbox marker is not lost to the generic <li> rule.
  out = out.replace(
    /<li[^>]*\bdata-checked="(true|false)"[^>]*>([\s\S]*?)<\/li>/gi,
    (_m, checked: string, text: string) =>
      `\n- [${checked === 'true' ? 'x' : ' '}] ${stripTags(text).trim()}`,
  );
  out = out.replace(
    /<li[^>]*>([\s\S]*?)<\/li>/gi,
    (_m, text: string) => `\n- ${stripTags(text).trim()}`,
  );
  out = out.replace(/<\/?(ul|ol)[^>]*>/gi, '\n');

  for (let level = 6; level >= 1; level--) {
    const tag = `h${level}`;
    out = out.replace(
      new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'gi'),
      (_m, text: string) => `\n${'#'.repeat(level)} ${stripTags(text).trim()}\n`,
    );
  }

  out = out.replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_m, text: string) => {
    const lines = stripTags(text).trim().split('\n');
    return `\n${lines.map((line) => `> ${line}`).join('\n')}\n`;
  });

  out = out.replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, (_m, text: string) => `\n${text.trim()}\n`);
  out = out.replace(/<br\s*\/?>/gi, '\n');
  out = out.replace(/<hr\s*\/?>/gi, '\n---\n');

  out = decodeEntities(stripTags(out));
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_IN_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const INLINE_PREFIX = 'inline:';

// An inline image becomes an attachment of its issue; the Attachments phase stores it.
function inlineImageLink(assetId: string): string {
  return attachmentLink(`${INLINE_PREFIX}${assetId.toLowerCase()}`);
}

// A "]" or "\\" in the text would end or break the markdown image's label.
function altText(alt: string): string {
  return alt.replace(/[\\\]]/g, (c) => `\\${c}`);
}

function attr(tag: string, name: string): string {
  return tag.match(new RegExp(`\\b${name}="([^"]*)"`, 'i'))?.[1] ?? '';
}

// Plane's web app serves an uploaded asset under /api/assets/v2/...; the id is the last uuid.
function assetIdOfUrl(src: string): string | null {
  if (!src.includes('/api/assets/v2/')) return null;
  return src.match(UUID_IN_TEXT)?.at(-1) ?? null;
}

// The asset ids of the inline images in Plane HTML, each once, in order.
export function inlineAssetIds(html: string): string[] {
  const ids = new Set<string>();
  for (const tag of html.match(/<image-component\b[^>]*>/gi) ?? []) {
    const src = attr(tag, 'src');
    if (UUID.test(src)) ids.add(src.toLowerCase());
  }
  for (const tag of html.match(/<img\b[^>]*>/gi) ?? []) {
    const asset = assetIdOfUrl(attr(tag, 'src'));
    if (asset) ids.add(asset.toLowerCase());
  }
  return [...ids];
}

// The stored name is unique per image: the Attachments phase reuses a file of the same
// name on the issue, and pasted images are often all "image.png".
function inlineImageFilename(assetId: string, assetName: string, assetType: string): string {
  const fromName = assetName.match(/\.([a-z0-9]{1,8})$/i)?.[1];
  const fromType = assetType.match(/^image\/([a-z0-9]+)/i)?.[1];
  const ext = (fromName ?? fromType)?.toLowerCase();
  const base = `image-${assetId.slice(0, 8)}`;
  return ext ? `${base}.${ext}` : base;
}

function stripTags(html: string): string {
  let out = html;
  let prev: string;
  do {
    prev = out;
    out = out.replace(/<[^>]*>/g, '');
  } while (out !== prev);
  return out;
}

const ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#39': "'",
};

function decodeEntities(text: string): string {
  return text.replace(/&(nbsp|amp|lt|gt|quot|#39);/g, (_m, name: string) => ENTITIES[name]!);
}

interface PlaneMember {
  id: string;
  email: string;
  display_name?: string;
  first_name?: string;
  last_name?: string;
}

interface PlaneComment {
  id: string;
  comment_html: string;
  created_by: string;
  created_at: string;
  reply_to_comment?: string | null;
}

// Plane's Page.access: 0 public, 1 private.
const PRIVATE_ACCESS = 1;

interface PlanePage {
  id: string;
  name?: string | null;
  description_html?: string | null;
  parent_id?: string | null;
  archived_at?: string | null;
  owned_by?: string | null;
  access?: number;
  created_at: string;
  updated_at: string;
}

interface PlaneListEnvelope<T> {
  results: T[];
  next_cursor: string | null;
  next_page_results: boolean;
}

export class PlaneReader implements SourceReader {
  private membersPromise: Promise<Map<string, PlaneMember>> | null = null;
  private modulesPromise: Promise<PlaneModule[]> | null = null;
  private moduleIdsPromise: Promise<Map<string, string[]>> | null = null;
  private propertiesPromise: Promise<PlaneProperty[]> | null = null;
  // A reader lives for one tick; Create reads an issue's work item and comments again
  // to list its inline images, so they are kept for that tick.
  private readonly workItems = new Map<string, Promise<PlaneWorkItem>>();
  private readonly comments = new Map<string, Promise<PlaneComment[]>>();

  constructor(
    private readonly credential: PlaneCredential,
    private readonly projectId: string,
    private readonly fetch: typeof pinnedFetch = pinnedFetch,
  ) {}

  async describeSource(): Promise<SourceProject> {
    const project = await this.getJson<{ name: string }>('/');
    // Plane Cloud serves its API and its app on two hosts; a self-hosted instance on one.
    const app = new URL(this.credential.baseUrl);
    if (app.host === 'api.plane.so') app.host = 'app.plane.so';
    const base = app.href.replace(/\/$/, '');
    const slug = encodeURIComponent(this.credential.workspaceSlug);
    return {
      name: project.name,
      url: `${base}/${slug}/projects/${encodeURIComponent(this.projectId)}/issues/`,
    };
  }

  async listStates(): Promise<CanonicalState[]> {
    const rows = await this.getResults<{ id: string; name: string; group: string }>('/states/');
    return rows.map((s) => ({
      sourceId: s.id,
      name: s.name,
      category: normalizeStateCategory(s.group),
    }));
  }

  async listLabels(): Promise<CanonicalLabel[]> {
    const rows = await this.getResults<{ id: string; name: string; color?: string }>('/labels/');
    return rows.map((l) => ({ sourceId: l.id, name: l.name, color: l.color }));
  }

  async listCycles(): Promise<CanonicalCycle[]> {
    const rows = await this.getResults<{
      id: string;
      name: string;
      start_date: string | null;
      end_date: string | null;
      description?: string;
    }>('/cycles/');
    // Cycles carry full timestamps, not dates; itsaplan's cycle.startDate/
    // endDate are date-only so the time of day is dropped here.
    return rows
      .filter((c) => c.start_date && c.end_date)
      .map((c) => ({
        sourceId: c.id,
        name: c.name,
        startDate: dateOnly(c.start_date!),
        endDate: dateOnly(c.end_date!),
        goal: c.description || undefined,
      }));
  }

  async listIssues(cursor: string | null): Promise<Page<CanonicalIssue>> {
    const query = `per_page=${PER_PAGE}&expand=assignees,labels,state${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const envelope = await this.getJson<PlaneListEnvelope<PlaneWorkItem>>(`/work-items/?${query}`);
    // Discover stores only the ids; getIssue reads the modules for Create.
    return {
      items: envelope.results.map((raw) => mapWorkItem(raw, [])),
      cursor: nextPageCursor(envelope.next_cursor, envelope.next_page_results),
    };
  }

  async getIssue(sourceId: string): Promise<CanonicalIssue> {
    const raw = await this.workItem(sourceId);
    const issue = mapWorkItem(raw, (await this.moduleIds()).get(raw.id) ?? []);
    issue.customFields = await this.customFieldValues(raw.id);
    return issue;
  }

  async getIssueParentId(sourceId: string): Promise<string | null> {
    const raw = await this.workItem(sourceId);
    return raw.parent_id ?? raw.parent ?? null;
  }

  async listIssueTypes(): Promise<CanonicalIssueType[]> {
    const rows = await this.orNone(() =>
      this.getJson<{ id: string; name: string; is_epic?: boolean }[]>('/work-item-types'),
    );
    return rows.map((t) => ({ sourceId: t.id, name: t.name, isEpic: t.is_epic ?? false }));
  }

  async listMilestones(): Promise<CanonicalMilestone[]> {
    const rows = await this.orNone(() =>
      this.getAllResults<{
        id: string;
        title: string;
        description?: string | null;
        target_date?: string | null;
      }>('/milestones'),
    );
    return rows.map((m) => ({
      sourceId: m.id,
      title: m.title,
      description: m.description ?? '',
      targetDate: m.target_date ? dateOnly(m.target_date) : null,
    }));
  }

  async listModules(): Promise<CanonicalModule[]> {
    const [rows, members] = await Promise.all([this.rawModules(), this.members()]);
    return rows.map((m) => ({
      sourceId: m.id,
      name: m.name,
      description: m.description ?? '',
      status: MODULE_STATUS_MAP[m.status ?? ''] ?? 'backlog',
      leadEmail: (m.lead && members.get(m.lead)?.email) || null,
      startDate: m.start_date ? dateOnly(m.start_date) : null,
      targetDate: m.target_date ? dateOnly(m.target_date) : null,
    }));
  }

  async listIssueWorklogs(issueSourceId: string): Promise<CanonicalWorklog[]> {
    const rows = await this.orNone(() =>
      this.getJson<
        {
          id: string;
          duration: number;
          description?: string | null;
          logged_by?: string | null;
          created_at: string;
        }[]
      >(`/work-items/${issueSourceId}/worklogs`),
    );
    if (rows.length === 0) return [];
    const members = await this.members();
    return rows.map((w) => ({
      sourceId: w.id,
      authorEmail: (w.logged_by && members.get(w.logged_by)?.email) || null,
      minutes: w.duration,
      spentOn: dateOnly(w.created_at),
      note: w.description || null,
    }));
  }

  async listIssueRelations(issueSourceId: string): Promise<CanonicalRelation[]> {
    // Not a list: one array per relation kind, each holding the related issue's
    // id directly (confirmed live) — {blocking: [...], blocked_by: [...], ...},
    // not {relation_type, related_work_item}[].
    // An entry is the related issue's id, or an object carrying it as issue_id.
    const grouped = await this.getJson<Record<string, (string | { issue_id: string })[]>>(
      `/work-items/${issueSourceId}/relations/`,
    );
    return Object.entries(grouped).flatMap(([planeKind, entries]) => {
      const mapped = RELATION_KIND_MAP[planeKind];
      if (!mapped) return [];
      return entries.map((entry) => {
        const other = typeof entry === 'string' ? entry : entry.issue_id;
        return {
          kind: mapped.kind,
          sourceIssueSourceId: mapped.swap ? other : issueSourceId,
          targetIssueSourceId: mapped.swap ? issueSourceId : other,
        };
      });
    });
  }

  async listIssueComments(issueSourceId: string): Promise<CanonicalComment[]> {
    const rows = await this.rawComments(issueSourceId);
    if (rows.length === 0) return [];
    const members = await this.members();
    return rows.map((c) => {
      const author = members.get(c.created_by);
      return {
        sourceId: c.id,
        authorEmail: author?.email ?? null,
        authorName: author ? memberName(author) : 'Unknown',
        bodyMarkdown: htmlToMarkdown(c.comment_html),
        createdAt: c.created_at,
        replyToSourceId: c.reply_to_comment ?? null,
      };
    });
  }

  async listCustomFields(): Promise<CanonicalCustomField[]> {
    const properties = await this.properties();
    return properties.map((p) => ({
      sourceId: p.id,
      name: p.display_name || p.name,
      fieldType: fieldTypeOf(p)!,
      options: sortedOptions(p).map((o) => o.name),
    }));
  }

  async listIssueChecklists(): Promise<CanonicalChecklist[]> {
    return [];
  }

  // The files attached to the work item, then each image embedded in its description or
  // comments. An inline image's name and type come from its resolve.
  async listIssueAttachments(issueSourceId: string): Promise<CanonicalAttachment[]> {
    const rows = await this.getJson<
      { id: string; attributes: { name: string; type: string; size: number } }[]
    >(`/work-items/${issueSourceId}/attachments/`);
    const [item, comments] = await Promise.all([
      this.workItem(issueSourceId),
      this.rawComments(issueSourceId),
    ]);
    const html = [item.description_html ?? '', ...comments.map((c) => c.comment_html ?? '')];
    const inline = inlineAssetIds(html.join('\n'));
    return [
      ...rows.map((a) => ({
        sourceId: a.id,
        filename: a.attributes.name,
        contentType: a.attributes.type,
        sizeBytes: a.attributes.size,
      })),
      ...inline.map((id) => ({
        sourceId: `${INLINE_PREFIX}${id}`,
        filename: `image-${id.slice(0, 8)}`,
        contentType: '',
        sizeBytes: 0,
      })),
    ];
  }

  async listPages(): Promise<CanonicalPage[]> {
    const read = (query: string) =>
      this.orNone(() => this.getAllResults<PlanePage>(`/pages${query}`));
    const [active, archived] = await Promise.all([read(''), read('?archived=true')]);
    const rows = [...active, ...archived];
    if (rows.length === 0) return [];
    const members = await this.members();
    const base = this.credential.baseUrl.replace(/\/$/, '');
    // Images in a page keep the address Plane's web app shows them at.
    const imageLink = (id: string) =>
      `${base}/api/assets/v2/workspaces/${this.credential.workspaceSlug}/projects/${this.projectId}/${id}/`;
    return rows.map((p) => ({
      sourceId: p.id,
      title: p.name ?? '',
      bodyMarkdown: htmlToMarkdown(p.description_html ?? '', imageLink),
      parentSourceId: p.parent_id ?? null,
      archivedAt: p.archived_at ?? null,
      ownerEmail: (p.owned_by && members.get(p.owned_by)?.email) || null,
      isPrivate: p.access === PRIVATE_ACCESS,
      createdAt: p.created_at,
      updatedAt: p.updated_at,
    }));
  }

  // Two-hop resolve, confirmed live (see "Attachments" in the notes file): this
  // call itself 302s to an S3 URL valid for exactly an hour, needing no Plane
  // auth — never resolved ahead of the moment it's actually downloaded.
  async resolveAttachmentDownload(
    issueSourceId: string,
    attachmentSourceId: string,
  ): Promise<AttachmentDownload> {
    if (attachmentSourceId.startsWith(INLINE_PREFIX)) {
      return this.resolveInlineImage(attachmentSourceId.slice(INLINE_PREFIX.length));
    }
    const path = `/work-items/${issueSourceId}/attachments/${attachmentSourceId}/`;
    const res = await this.requestRaw(path);
    const location = res.headers.get('location');
    if (res.status < 300 || res.status >= 400 || !location) {
      throw new Error(
        `Plane attachment resolve did not redirect: GET ${path} -> HTTP ${res.status}`,
      );
    }
    return { url: location };
  }

  // The workspace assets endpoint answers a presigned URL that needs no Plane auth, like
  // an attachment's redirect. 400 (not uploaded), 403 and 404 skip the image.
  private async resolveInlineImage(assetId: string): Promise<AttachmentDownload> {
    const base = this.credential.baseUrl.replace(/\/$/, '');
    const path = `/workspaces/${this.credential.workspaceSlug}/assets/${encodeURIComponent(assetId)}/`;
    let res: Response;
    try {
      res = await this.requestUrl(`${base}/api/v1${path}`, path);
    } catch (error) {
      if (error instanceof PlaneNotFoundError) {
        throw new AttachmentRejectedError('the image is no longer in Plane');
      }
      throw error;
    }
    if (res.status === 400 || res.status === 403) {
      throw new AttachmentRejectedError(`Plane refused the image: HTTP ${res.status}`);
    }
    if (!res.ok) throw new Error(`Plane request failed: GET ${path} -> HTTP ${res.status}`);
    const asset = (await res.json()) as {
      asset_url?: string;
      asset_name?: string;
      asset_type?: string;
    };
    if (!asset.asset_url) throw new AttachmentRejectedError('Plane gave no address for the image');
    return {
      url: asset.asset_url,
      filename: inlineImageFilename(assetId, asset.asset_name ?? '', asset.asset_type ?? ''),
      ...(asset.asset_type ? { contentType: asset.asset_type } : {}),
    };
  }

  private rawComments(issueSourceId: string): Promise<PlaneComment[]> {
    let rows = this.comments.get(issueSourceId);
    if (!rows) {
      rows = this.getResults<PlaneComment>(`/work-items/${issueSourceId}/comments/`);
      this.comments.set(issueSourceId, rows);
    }
    return rows;
  }

  // members/ is flat, unpaginated, and carries email directly — exactly what
  // comment authors (bare user ids, since expand does not reach the comments
  // endpoint) need to be matched against. Fetched once per job run and cached.
  private members(): Promise<Map<string, PlaneMember>> {
    if (!this.membersPromise) {
      this.membersPromise = this.getJson<PlaneMember[]>('/members/').then(
        (rows) => new Map(rows.map((m) => [m.id, m])),
      );
    }
    return this.membersPromise;
  }

  private workItem(sourceId: string): Promise<PlaneWorkItem> {
    let item = this.workItems.get(sourceId);
    if (!item) {
      item = this.getJson<PlaneWorkItem>(`/work-items/${sourceId}/?expand=assignees,labels,state`);
      this.workItems.set(sourceId, item);
    }
    return item;
  }

  // Fork-only endpoints answer 404 on an upstream Plane.
  private async orNone<T>(read: () => Promise<T[]>): Promise<T[]> {
    try {
      return await read();
    } catch (error) {
      if (error instanceof PlaneNotFoundError) return [];
      throw error;
    }
  }

  private rawModules(): Promise<PlaneModule[]> {
    this.modulesPromise ??= Promise.all([
      this.getAllResults<PlaneModule>('/modules/'),
      this.getAllResults<PlaneModule>('/archived-modules/'),
    ]).then(([active, archived]) => [...active, ...archived]);
    return this.modulesPromise;
  }

  // Walked once per reader, and only when the project has modules: each module's work
  // items, inverted to issue -> modules.
  private moduleIds(): Promise<Map<string, string[]>> {
    this.moduleIdsPromise ??= this.rawModules().then(async (modules) => {
      const byIssue = new Map<string, string[]>();
      for (const m of modules) {
        const items = await this.getAllResults<{ id: string }>(`/modules/${m.id}/module-issues/`);
        for (const item of items) byIssue.set(item.id, [...(byIssue.get(item.id) ?? []), m.id]);
      }
      return byIssue;
    });
    return this.moduleIdsPromise;
  }

  // Only the properties that map to a field; values are read for these alone. The fork
  // embeds each property's options.
  private properties(): Promise<PlaneProperty[]> {
    this.propertiesPromise ??= this.orNone(() =>
      this.getJson<PlaneProperty[]>('/work-item-properties'),
    ).then((rows) =>
      rows
        .filter((p) => p.is_active !== false && fieldTypeOf(p) !== null)
        .map((p) => ({ ...p, options: p.options?.filter((o) => o.is_active !== false) })),
    );
    return this.propertiesPromise;
  }

  private async customFieldValues(issueSourceId: string): Promise<CanonicalCustomFieldValue[]> {
    const properties = await this.properties();
    if (properties.length === 0) return [];
    const members = await this.members();
    const out: CanonicalCustomFieldValue[] = [];
    for (const p of properties) {
      let body: PlaneValue | PlaneValue[];
      try {
        body = await this.getJson<PlaneValue | PlaneValue[]>(
          `/work-items/${issueSourceId}/work-item-properties/${p.id}/values`,
        );
      } catch (error) {
        if (error instanceof PlaneNotFoundError) continue;
        throw error;
      }
      const raws = (Array.isArray(body) ? body : [body]).map((v) => v.value);
      const value = convertValue(p, raws, members);
      if (value !== null) out.push({ fieldSourceId: p.id, value });
    }
    return out;
  }

  private async getJson<T>(path: string): Promise<T> {
    const res = await this.request(path);
    return (await res.json()) as T;
  }

  // states/, labels/ and cycles/ are the same paginated envelope as work-items,
  // confirmed live — not the bare array members/ returns. Small enough lists
  // that the default per_page covers them in one page.
  private async getResults<T>(path: string): Promise<T[]> {
    return (await this.getJson<PlaneListEnvelope<T>>(path)).results;
  }

  // Every page of a paginated list, up to MAX_PAGES.
  private async getAllResults<T>(path: string): Promise<T[]> {
    const out: T[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      if (++pages > MAX_PAGES)
        throw new Error(`Plane list ${path} has more than ${MAX_PAGES} pages`);
      const query = `per_page=${PER_PAGE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const envelope: PlaneListEnvelope<T> = await this.getJson(
        `${path}${path.includes('?') ? '&' : '?'}${query}`,
      );
      out.push(...envelope.results);
      cursor = nextPageCursor(envelope.next_cursor, envelope.next_page_results);
    } while (cursor);
    return out;
  }

  private async request(path: string): Promise<Response> {
    const res = await this.requestRaw(path);
    if (!res.ok) throw new Error(`Plane request failed: GET ${path} -> HTTP ${res.status}`);
    return res;
  }

  // The rate-limit and 404 checks every Plane call needs, without requiring a
  // 2xx status — resolveAttachmentDownload's whole point is a 3xx response.
  private async requestRaw(path: string): Promise<Response> {
    const base = this.credential.baseUrl.replace(/\/$/, '');
    const url = `${base}/api/v1/workspaces/${this.credential.workspaceSlug}/projects/${this.projectId}${path}`;
    return this.requestUrl(url, path);
  }

  private async requestUrl(url: string, path: string): Promise<Response> {
    const res = await this.fetch(url, {
      headers: { 'X-Api-Key': this.credential.apiKey },
      timeoutMs: 15_000,
      maxBytes: MAX_RESPONSE_BYTES,
    });
    const backoff = rateLimitBackoffMs({
      status: res.status,
      remaining: res.headers.get('x-ratelimit-remaining'),
      resetEpochSec: res.headers.get('x-ratelimit-reset'),
      retryAfterSec: res.headers.get('retry-after'),
    });
    // x-ratelimit-remaining reaching 0 counts too, not only a 429.
    if (backoff !== null) throw new SourceRateLimitedError(backoff, 'Plane rate limit reached');
    if (res.status === 404) throw new PlaneNotFoundError(path);
    return res;
  }
}

function memberName(m: PlaneMember): string {
  return m.display_name || [m.first_name, m.last_name].filter(Boolean).join(' ') || m.email;
}

interface PlaneValue {
  value: string | number | boolean | null;
}

function sortedOptions(p: PlaneProperty): PlaneOption[] {
  return [...(p.options ?? [])].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
}

function convertValue(
  p: PlaneProperty,
  raws: PlaneValue['value'][],
  members: Map<string, PlaneMember>,
): CanonicalCustomFieldValue['value'] {
  const present = raws.filter((v) => v !== null && v !== '');
  if (present.length === 0) return null;
  switch (p.property_type) {
    case 'OPTION': {
      const names = present.flatMap((id) => p.options?.find((o) => o.id === id)?.name ?? []);
      if (names.length === 0) return null;
      return p.is_multi ? names : names[0]!;
    }
    case 'RELATION':
      return members.get(String(present[0]))?.email ?? null;
    case 'DECIMAL': {
      const n = Number(present[0]);
      return Number.isFinite(n) ? n : null;
    }
    case 'BOOLEAN':
      return Boolean(present[0]);
    case 'DATETIME':
      return dateOnly(String(present[0]));
    default:
      return String(present[0]);
  }
}

function dateOnly(isoTimestamp: string): string {
  return isoTimestamp.slice(0, 10);
}

// Plane's work-item shape. title/cycle/parent/due-date field names below are a
// best-effort reading (name / cycle_id / parent_id / target_date) — the notes
// file confirms description_html, state, assignees and labels live but does
// not pin these down; verify against a live response if issues import with an
// empty title, or a missing cycle/parent/due date.
interface PlaneWorkItem {
  id: string;
  name?: string;
  title?: string;
  sequence_id: number;
  description_html: string;
  state?: { id: string } | string;
  assignees?: ({ email: string } | string)[];
  labels?: ({ id: string } | string)[];
  cycle_id?: string | null;
  cycle?: string | null;
  parent_id?: string | null;
  parent?: string | null;
  type_id?: string | null;
  milestone_id?: string | null;
  priority?: string | null;
  start_date?: string | null;
  target_date?: string | null;
  due_date?: string | null;
  created_at: string;
  updated_at: string;
}

function mapWorkItem(raw: PlaneWorkItem, moduleSourceIds: string[]): CanonicalIssue {
  return {
    sourceId: raw.id,
    sequenceId: raw.sequence_id,
    title: raw.name ?? raw.title ?? '',
    descriptionMarkdown: htmlToMarkdown(raw.description_html),
    typeSourceId: raw.type_id ?? null,
    milestoneSourceId: raw.milestone_id ?? null,
    moduleSourceIds,
    stateSourceId: typeof raw.state === 'string' ? raw.state : (raw.state?.id ?? ''),
    assigneeEmail: firstAssigneeEmail(raw.assignees),
    watcherEmails: [],
    labelSourceIds: (raw.labels ?? []).map((l) => (typeof l === 'string' ? l : l.id)),
    cycleSourceId: raw.cycle_id ?? raw.cycle ?? null,
    parentSourceId: raw.parent_id ?? raw.parent ?? null,
    priority: raw.priority ?? null,
    startDate: raw.start_date ?? null,
    dueDate: raw.target_date ?? raw.due_date ?? null,
    // getIssue reads the values; the Discover listing does not.
    customFields: [],
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    archivedAt: null,
  };
}

function firstAssigneeEmail(assignees: PlaneWorkItem['assignees']): string | null {
  const first = assignees?.[0];
  if (!first) return null;
  return typeof first === 'string' ? null : first.email;
}
