import { and, eq, gt, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { briefVisit, db, project, team, user, userPreference, userSlackAccount } from '@repo/db';
import { readableProjectIds } from '#shared/access';
import { escapeMrkdwn } from '#modules/notifications/outbound';
import { slackAppsByWorkspace } from '#modules/slack/service';
import { briefFor, type BriefResponse, type MilestoneDueRow } from './brief';
import { localDate, type SupervisionIssueRef } from './service';
import { postSlack as defaultPostSlack, type PostSlack } from './slack-client';

// The daily Slack DMs: the brief once the user's local clock passes 09:00, and an alert on
// milestones due by tomorrow. Each is sent at most once per user per local day, also with
// several api replicas: a run claims the day in brief_visit with a conditional UPDATE before
// it sends, and gives it back when Slack refuses.

const BRIEF_HOUR = 9;
const BATCH = 200;
const LIST_MAX = 5;
const TITLE_MAX = 150;
const DAY_MS = 86_400_000;

interface SlackMessage {
  text: string;
  blocks: unknown[];
}

const cut = (value: string) => {
  const chars = [...value];
  return chars.length > TITLE_MAX ? `${chars.slice(0, TITLE_MAX).join('')}…` : value;
};

const issueLine = (ref: SupervisionIssueRef, tag = '') =>
  `*${escapeMrkdwn(ref.identifier)}* ${escapeMrkdwn(cut(ref.title))}${tag}`;

function listSection(heading: string, lines: string[]) {
  const shown = lines.slice(0, LIST_MAX).map((line) => `• ${line}`);
  if (lines.length > LIST_MAX) shown.push(`and ${lines.length - LIST_MAX} more`);
  return { type: 'section', text: { type: 'mrkdwn', text: `*${heading}*\n${shown.join('\n')}` } };
}

function briefButton(appUrl: string): unknown[] {
  if (!appUrl) return [];
  const button = {
    type: 'button',
    text: { type: 'plain_text', text: 'Open Brief' },
    url: `${appUrl}/brief`,
  };
  return [{ type: 'actions', elements: [button] }];
}

// The brief as a Slack message, or null when it lists nothing.
export function briefBlocks(brief: BriefResponse, appUrl: string): SlackMessage | null {
  const done = brief.done.flatMap((group) => group.items);
  const counts = [
    brief.needsMe.length,
    brief.blocked.length,
    done.length,
    brief.milestonesDue.length,
  ];
  if (counts.every((n) => n === 0)) return null;
  const text = `${counts[0]} need you · ${counts[1]} blocked · ${counts[2]} done · ${counts[3]} milestones due`;
  const sections = [
    listSection(
      'Needs you',
      brief.needsMe.map((row) =>
        issueLine(
          row.issue,
          row.overdue ? ' (overdue)' : row.why === 'decision' ? ' (decision)' : '',
        ),
      ),
    ),
    listSection(
      'Blocked',
      brief.blocked.map((row) => issueLine(row.issue)),
    ),
    listSection(
      'Done since you last looked',
      done.map((item) => issueLine(item.issue)),
    ),
    listSection(
      'Milestones due',
      brief.milestonesDue.map(
        (m) =>
          `*${escapeMrkdwn(cut(m.title))}* (${escapeMrkdwn(m.projectKey)}) due ${m.targetDate}: ${m.open} of ${m.total} open`,
      ),
    ),
  ].filter((_, i) => counts[i]! > 0);
  return {
    text,
    blocks: [
      { type: 'header', text: { type: 'plain_text', text: 'Your brief' } },
      { type: 'context', elements: [{ type: 'mrkdwn', text }] },
      ...sections,
      ...briefButton(appUrl),
    ],
  };
}

function dueWords(targetDate: string, today: string): string {
  const days = Math.round((Date.parse(targetDate) - Date.parse(today)) / DAY_MS);
  if (days === 1) return 'due tomorrow';
  if (days === 0) return 'due today';
  return `overdue by ${-days} day${days === -1 ? '' : 's'}`;
}

// The milestones with open issues due by tomorrow as a Slack message, or null when none is.
export function milestoneAlertBlocks(
  rows: MilestoneDueRow[],
  today: string,
  appUrl: string,
): SlackMessage | null {
  const tomorrow = new Date(Date.parse(today) + DAY_MS).toISOString().slice(0, 10);
  const due = rows.filter((row) => row.open > 0 && row.targetDate <= tomorrow);
  if (due.length === 0) return null;
  const lines = due.map(
    (m) =>
      `*${escapeMrkdwn(cut(m.title))}* (${escapeMrkdwn(m.projectKey)}) ${dueWords(m.targetDate, today)}: ` +
      `${m.open} of ${m.total} open, ${m.assignedToMeOpen} yours`,
  );
  return {
    text: `Milestones due: ${due.length}`,
    blocks: [listSection('Milestones due soon', lines), ...briefButton(appUrl)],
  };
}

function localHour(timezone: string, now: Date): number {
  const hour = (timeZone: string) =>
    Number(
      new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(now),
    );
  try {
    return hour(timezone);
  } catch {
    return hour('UTC');
  }
}

// The Slack workspace each project sends to, and a bot token for each Slack workspace.
async function slackTargets() {
  const rows = await db
    .select({ projectId: project.id, workspaceId: team.workspaceId })
    .from(project)
    .innerJoin(team, eq(team.id, project.teamId))
    .where(isNull(project.archivedAt));
  const apps = await slackAppsByWorkspace([...new Set(rows.map((r) => r.workspaceId))]);
  const projectTeam = new Map<number, string>();
  const botTokens = new Map<string, string>();
  for (const { projectId, workspaceId } of rows) {
    const app = apps.get(workspaceId);
    if (!app) continue;
    projectTeam.set(projectId, app.slackTeamId);
    if (!botTokens.has(app.slackTeamId)) botTokens.set(app.slackTeamId, app.botToken);
  }
  return { projectTeam, botTokens };
}

type DayKey = 'slackBriefSentOn' | 'slackAlertsSentOn';

async function claimDay(userId: string, key: DayKey, today: string): Promise<boolean> {
  const claimed = await db
    .update(briefVisit)
    .set({ [key]: today })
    .where(
      and(eq(briefVisit.userId, userId), or(isNull(briefVisit[key]), lt(briefVisit[key], today))),
    )
    .returning({ userId: briefVisit.userId });
  return claimed.length > 0;
}

async function releaseDay(userId: string, key: DayKey, today: string, previous: string | null) {
  await db
    .update(briefVisit)
    .set({ [key]: previous })
    .where(and(eq(briefVisit.userId, userId), eq(briefVisit[key], today)));
}

export async function runSlackDigest(
  now: Date = new Date(),
  deps: { postSlack: PostSlack } = { postSlack: defaultPostSlack },
): Promise<void> {
  const { projectTeam, botTokens } = await slackTargets();
  if (botTokens.size === 0) return;
  const appUrl = process.env.APP_URL ?? '';
  // A Slack workspace that is rate limited or down gets nothing more in this pass.
  const paused = new Set<string>();
  let after = '';
  for (;;) {
    const users = await db
      .selectDistinctOn([userSlackAccount.userId], {
        userId: userSlackAccount.userId,
        slackTeamId: userSlackAccount.slackTeamId,
        slackUserId: userSlackAccount.slackUserId,
        timezone: userPreference.timezone,
        briefSentOn: briefVisit.slackBriefSentOn,
        alertsSentOn: briefVisit.slackAlertsSentOn,
      })
      .from(userSlackAccount)
      .innerJoin(user, eq(user.id, userSlackAccount.userId))
      .leftJoin(userPreference, eq(userPreference.userId, userSlackAccount.userId))
      .leftJoin(briefVisit, eq(briefVisit.userId, userSlackAccount.userId))
      .where(
        and(
          inArray(userSlackAccount.slackTeamId, [...botTokens.keys()]),
          sql`${user.active} is not false`,
          gt(userSlackAccount.userId, after),
        ),
      )
      .orderBy(userSlackAccount.userId, userSlackAccount.slackTeamId)
      .limit(BATCH);
    for (const target of users) {
      if (paused.has(target.slackTeamId)) continue;
      try {
        await digestUser(target, now, appUrl, projectTeam, botTokens, paused, deps.postSlack);
      } catch (err) {
        console.error('[slack-digest] user failed:', err);
      }
    }
    if (users.length < BATCH) return;
    after = users[users.length - 1]!.userId;
  }
}

async function digestUser(
  target: {
    userId: string;
    slackTeamId: string;
    slackUserId: string;
    timezone: string | null;
    briefSentOn: string | null;
    alertsSentOn: string | null;
  },
  now: Date,
  appUrl: string,
  projectTeam: Map<number, string>,
  botTokens: Map<string, string>,
  paused: Set<string>,
  postSlack: PostSlack,
): Promise<void> {
  const timezone = target.timezone ?? 'UTC';
  if (localHour(timezone, now) < BRIEF_HOUR) return;
  const today = localDate(timezone, now);
  const due = (sentOn: string | null) => sentOn === null || sentOn < today;
  if (!due(target.briefSentOn) && !due(target.alertsSentOn)) return;
  await db.insert(briefVisit).values({ userId: target.userId }).onConflictDoNothing();

  let brief: BriefResponse | undefined;
  // Only the projects that send to this Slack workspace: another product workspace's
  // issues stay out of it.
  const loadBrief = async () => {
    if (brief) return brief;
    const readable = await readableProjectIds(target.userId, [['work_items', 'read']]);
    brief = await briefFor(target.userId, {
      projectIds: readable.filter((id) => projectTeam.get(id) === target.slackTeamId),
      now,
    });
    return brief;
  };

  const sendOnce = async (
    key: DayKey,
    previous: string | null,
    build: () => Promise<SlackMessage | null>,
  ) => {
    if (!due(previous) || paused.has(target.slackTeamId)) return;
    if (!(await claimDay(target.userId, key, today))) return;
    try {
      const message = await build();
      if (!message) return;
      const result = await postSlack(botTokens.get(target.slackTeamId)!, 'chat.postMessage', {
        channel: target.slackUserId,
        text: message.text,
        blocks: message.blocks,
        unfurl_links: false,
        unfurl_media: false,
      });
      if (result.ok) return;
      console.error(`[slack-digest] ${result.error}`);
      if (result.retryable) paused.add(target.slackTeamId);
    } catch (err) {
      console.error('[slack-digest] send failed:', err);
    }
    await releaseDay(target.userId, key, today, previous);
  };

  await sendOnce('slackBriefSentOn', target.briefSentOn, async () =>
    briefBlocks(await loadBrief(), appUrl),
  );
  await sendOnce('slackAlertsSentOn', target.alertsSentOn, async () =>
    milestoneAlertBlocks((await loadBrief()).milestonesDue, today, appUrl),
  );
}
