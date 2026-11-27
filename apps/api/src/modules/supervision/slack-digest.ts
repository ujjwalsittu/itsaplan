import { and, eq, gt, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import {
  briefVisit,
  db,
  getInstanceSlackConfig,
  project,
  team,
  user,
  userPreference,
  userSlackAccount,
} from '@repo/db';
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

interface SenderApp {
  botToken: string;
  slackTeamId: string;
}

// The app that serves each project, as slackAppForProject resolves it, keyed by its bot
// token, and the apps in the order a user reachable through several is sent by: the
// instance app first, then the app of the lowest workspace id.
async function slackTargets() {
  const rows = await db
    .select({ projectId: project.id, workspaceId: team.workspaceId })
    .from(project)
    .innerJoin(team, eq(team.id, project.teamId))
    .where(isNull(project.archivedAt));
  const [apps, instance] = await Promise.all([
    slackAppsByWorkspace([...new Set(rows.map((r) => r.workspaceId))]),
    getInstanceSlackConfig(),
  ]);
  const projectApp = new Map<number, string>();
  const rank = new Map<string, { app: SenderApp; rank: number }>();
  for (const { projectId, workspaceId } of rows) {
    const app = apps.get(workspaceId);
    if (!app) continue;
    projectApp.set(projectId, app.botToken);
    const order = app.botToken === instance.botToken ? -1 : workspaceId;
    const seen = rank.get(app.botToken);
    if (!seen || order < seen.rank) {
      rank.set(app.botToken, {
        app: { botToken: app.botToken, slackTeamId: app.slackTeamId },
        rank: order,
      });
    }
  }
  const senders = [...rank.values()].sort((x, y) => x.rank - y.rank).map((r) => r.app);
  return { projectApp, senders };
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
  const { projectApp, senders } = await slackTargets();
  if (senders.length === 0) return;
  const appUrl = process.env.APP_URL ?? '';
  // An app that is rate limited or whose Slack is down sends nothing more in this pass.
  const paused = new Set<string>();
  const teams = [...new Set(senders.map((app) => app.slackTeamId))];
  let after = '';
  for (;;) {
    const users = await db
      .selectDistinctOn([userSlackAccount.userId], {
        userId: userSlackAccount.userId,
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
          inArray(userSlackAccount.slackTeamId, teams),
          sql`${user.active} is not false`,
          gt(userSlackAccount.userId, after),
        ),
      )
      .orderBy(userSlackAccount.userId)
      .limit(BATCH);
    if (users.length === 0) return;
    const links = await db
      .select({
        userId: userSlackAccount.userId,
        slackTeamId: userSlackAccount.slackTeamId,
        slackUserId: userSlackAccount.slackUserId,
      })
      .from(userSlackAccount)
      .where(
        inArray(
          userSlackAccount.userId,
          users.map((u) => u.userId),
        ),
      );
    for (const target of users) {
      const slackUserIds = new Map(
        links.filter((l) => l.userId === target.userId).map((l) => [l.slackTeamId, l.slackUserId]),
      );
      try {
        await digestUser(
          { ...target, slackUserIds },
          { now, appUrl, projectApp, senders, paused, postSlack: deps.postSlack },
        );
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
    timezone: string | null;
    briefSentOn: string | null;
    alertsSentOn: string | null;
    slackUserIds: Map<string, string>;
  },
  pass: {
    now: Date;
    appUrl: string;
    projectApp: Map<number, string>;
    senders: SenderApp[];
    paused: Set<string>;
    postSlack: PostSlack;
  },
): Promise<void> {
  const { now, appUrl, projectApp, paused } = pass;
  const timezone = target.timezone ?? 'UTC';
  if (localHour(timezone, now) < BRIEF_HOUR) return;
  const today = localDate(timezone, now);
  const due = (sentOn: string | null) => sentOn === null || sentOn < today;
  if (!due(target.briefSentOn) && !due(target.alertsSentOn)) return;

  // One app carries the DM, and it covers only the projects that app serves: another app in
  // the same Slack workspace may belong to another tenant.
  const readable = await readableProjectIds(target.userId, [['work_items', 'read']]);
  const app = pass.senders.find(
    (a) =>
      target.slackUserIds.has(a.slackTeamId) &&
      readable.some((id) => projectApp.get(id) === a.botToken),
  );
  if (!app || paused.has(app.botToken)) return;
  const channel = target.slackUserIds.get(app.slackTeamId)!;
  await db.insert(briefVisit).values({ userId: target.userId }).onConflictDoNothing();

  let brief: BriefResponse | undefined;
  const loadBrief = async () => {
    brief ??= await briefFor(target.userId, {
      projectIds: readable.filter((id) => projectApp.get(id) === app.botToken),
      now,
    });
    return brief;
  };

  const sendOnce = async (
    key: DayKey,
    previous: string | null,
    build: () => Promise<SlackMessage | null>,
  ) => {
    if (!due(previous) || paused.has(app.botToken)) return;
    if (!(await claimDay(target.userId, key, today))) return;
    try {
      const message = await build();
      if (!message) return;
      const result = await pass.postSlack(app.botToken, 'chat.postMessage', {
        channel,
        text: message.text,
        blocks: message.blocks,
        unfurl_links: false,
        unfurl_media: false,
      });
      if (result.ok) return;
      console.error(`[slack-digest] ${result.error}`);
      // A permanent refusal (a missing scope, an unknown channel) would fail on every check.
      if (!result.retryable) return;
      paused.add(app.botToken);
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
