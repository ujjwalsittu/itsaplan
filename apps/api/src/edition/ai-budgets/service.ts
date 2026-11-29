import { aiAgent, db, team, user, workspace } from '@repo/db';
import { and, asc, eq, inArray, or, sql } from 'drizzle-orm';
import { HttpError, iso, num, pgErrorCode } from '#shared/lib';
import { ownPrices, tracedRuns, type AnalyticsScope } from '#modules/agents/core/runtime/analytics';
import { estimateCost, longInputSizes } from '#modules/agents/core/runtime/model-pricing';
import { spansTableExists } from '#modules/agents/core/runtime/store';
import type { InternalWork } from '#modules/agents/core/run-refusal';
import { agentBudget } from '../db/schema';

export type BudgetScope = 'workspace' | 'team' | 'agent';

type BudgetRow = typeof agentBudget.$inferSelect;

// A calendar month in UTC: `month` is 'YYYY-MM', `end` the start of the next month.
export interface Month {
  month: string;
  start: Date;
  end: Date;
}

export function monthOf(value?: string): Month {
  const now = new Date();
  const [year, index] = value
    ? value.split('-').map(Number)
    : [now.getUTCFullYear(), now.getUTCMonth() + 1];
  const start = new Date(Date.UTC(year!, index! - 1, 1));
  const end = new Date(Date.UTC(year!, index!, 1));
  return { month: start.toISOString().slice(0, 7), start, end };
}

const DAY_MS = 24 * 60 * 60 * 1000;

// How long before the month a run may start and still make calls in it. A run is stopped
// after at most an hour (MAX_RUN_SECONDS) and a chat stream after 30 minutes.
const RUN_LOOKBACK_MS = DAY_MS;

// The spans table is created by the agent runtime on its first start and never dropped.
let spansReady = false;
async function spansExist(): Promise<boolean> {
  spansReady ||= await spansTableExists();
  return spansReady;
}

// What a budget reads: the teams of its scope, narrowed to one agent for an agent budget.
interface SpendTarget extends AnalyticsScope {
  agentId?: number;
}

// The model cost of the calls the target's internal agents made in the month, per UTC day,
// including the calls of a run that started in the month before. The calls are priced as
// getAgentAnalytics prices them: summed per model and long-input band, then costed with
// the workspace's own prices before the built-in table. A call no price covers costs
// nothing here.
async function spendByDay(target: SpendTarget, month: Month): Promise<Map<string, number>> {
  const byDay = new Map<string, number>();
  if (target.teamIds.length === 0 || target.projectIds?.length === 0) return byDay;
  if (!(await spansExist())) return byDay;
  const sizes = sql.join(
    longInputSizes().map((size) => sql`${size}`),
    sql`, `,
  );
  const agent = target.agentId != null ? sql` AND runs.agent_id = ${target.agentId}` : sql``;
  const [rows, own] = await Promise.all([
    db.execute(sql`
      WITH runs AS (${tracedRuns(target, new Date(month.start.getTime() - RUN_LOOKBACK_MS))})
      SELECT to_char(s."startedAtZ" AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
             s.attributes->>'provider' AS provider,
             s.attributes->>'model' AS model,
             (SELECT count(*) FROM unnest(ARRAY[${sizes}]::bigint[]) AS size
               WHERE size <= (s.attributes->'usage'->>'inputTokens')::bigint)::int AS input_band,
             count(*)::int AS calls,
             coalesce(sum((s.attributes->'usage'->>'inputTokens')::bigint), 0) AS input_tokens,
             coalesce(sum((s.attributes->'usage'->>'outputTokens')::bigint), 0) AS output_tokens,
             coalesce(sum((s.attributes->'usage'->'inputDetails'->>'cacheRead')::bigint), 0)
               AS cache_read,
             coalesce(sum((s.attributes->'usage'->'inputDetails'->>'cacheWrite')::bigint), 0)
               AS cache_write
        FROM mastra_ai_spans s
        JOIN runs ON runs.trace_id = s."traceId"
       WHERE s."spanType" = 'model_inference'
         AND s."startedAtZ" >= ${month.start.toISOString()}::timestamptz
         AND s."startedAtZ" < ${month.end.toISOString()}::timestamptz${agent}
       GROUP BY 1, 2, 3, 4
    `),
    ownPrices(target),
  ]);
  for (const row of rows as unknown as {
    day: string;
    provider: string | null;
    model: string | null;
    calls: number;
    input_tokens: unknown;
    output_tokens: unknown;
    cache_read: unknown;
    cache_write: unknown;
  }[]) {
    if (!row.provider || !row.model) continue;
    const cost = estimateCost(
      row.provider,
      row.model,
      {
        inputTokens: num(row.input_tokens),
        outputTokens: num(row.output_tokens),
        cacheReadTokens: num(row.cache_read),
        cacheWriteTokens: num(row.cache_write),
      },
      row.calls,
      own,
    );
    if (cost != null) byDay.set(row.day, (byDay.get(row.day) ?? 0) + cost);
  }
  return byDay;
}

async function workspaceTeamIds(workspaceId: number): Promise<number[]> {
  const rows = await db.select({ id: team.id }).from(team).where(eq(team.workspaceId, workspaceId));
  return rows.map((row) => row.id);
}

async function targetOf(budget: BudgetRow, projectIds?: number[]): Promise<SpendTarget> {
  const narrowed = projectIds ? { projectIds } : {};
  if (budget.scope === 'team') return { teamIds: [budget.teamId!], ...narrowed };
  if (budget.scope === 'agent') {
    const [agent] = await db
      .select({ teamId: aiAgent.teamId })
      .from(aiAgent)
      .where(eq(aiAgent.id, budget.agentId!));
    return { teamIds: agent ? [agent.teamId] : [], agentId: budget.agentId!, ...narrowed };
  }
  return { teamIds: await workspaceTeamIds(budget.workspaceId), ...narrowed };
}

const sum = (byDay: Map<string, number>) => [...byDay.values()].reduce((a, b) => a + b, 0);

// What the budget's target spent in the month. `projectIds` leaves out the other projects.
export async function budgetSpend(
  budget: BudgetRow,
  month: Month,
  projectIds?: number[],
): Promise<number> {
  return sum(await spendByDay(await targetOf(budget, projectIds), month));
}

// The spend of every team of the workspace on each day of the month up to today.
export async function dailySpend(
  workspaceId: number,
  month: Month,
  projectIds?: number[],
): Promise<{ day: string; cost: number }[]> {
  const byDay = await spendByDay(
    { teamIds: await workspaceTeamIds(workspaceId), ...(projectIds ? { projectIds } : {}) },
    month,
  );
  const last = Math.min(month.end.getTime(), Date.now());
  const days: { day: string; cost: number }[] = [];
  for (let at = month.start.getTime(); at < last; at += DAY_MS) {
    const day = new Date(at).toISOString().slice(0, 10);
    days.push({ day, cost: byDay.get(day) ?? 0 });
  }
  return days;
}

// The month's spend if it goes on at the rate of the days so far, today counted whole.
// A month that has ended forecasts what it spent.
export function forecast(spent: number, month: Month): number {
  const now = Date.now();
  if (now >= month.end.getTime()) return spent;
  if (now < month.start.getTime()) return 0;
  const elapsed = Math.ceil((now - month.start.getTime() + 1) / DAY_MS);
  const days = Math.round((month.end.getTime() - month.start.getTime()) / DAY_MS);
  return (spent / elapsed) * days;
}

export interface BudgetDto {
  id: number;
  scope: BudgetScope;
  teamId: number | null;
  agentId: number | null;
  name: string;
  monthlyLimitUsd: number;
  spent: number;
  left: number;
  usedUp: boolean;
  createdAt: string;
  updatedAt: string;
}

// The name of each budget's target: the workspace, the team or the agent.
async function targetNames(rows: BudgetRow[]): Promise<Map<number, string>> {
  const names = new Map<number, string>();
  if (rows.length === 0) return names;
  const teamIds = rows.flatMap((row) => (row.teamId != null ? [row.teamId] : []));
  const agentIds = rows.flatMap((row) => (row.agentId != null ? [row.agentId] : []));
  const [workspaces, teams, agents] = await Promise.all([
    db
      .select({ id: workspace.id, name: workspace.name })
      .from(workspace)
      .where(inArray(workspace.id, [...new Set(rows.map((row) => row.workspaceId))])),
    teamIds.length
      ? db.select({ id: team.id, name: team.name }).from(team).where(inArray(team.id, teamIds))
      : [],
    agentIds.length
      ? db
          .select({ id: aiAgent.id, name: user.name })
          .from(aiAgent)
          .innerJoin(user, eq(user.id, aiAgent.userId))
          .where(inArray(aiAgent.id, agentIds))
      : [],
  ]);
  const byKind = {
    workspace: new Map(workspaces.map((row) => [row.id, row.name])),
    team: new Map(teams.map((row) => [row.id, row.name])),
    agent: new Map(agents.map((row) => [row.id, row.name])),
  };
  for (const row of rows) {
    const key = row.scope === 'team' ? row.teamId : row.scope === 'agent' ? row.agentId : null;
    const name =
      row.scope === 'team'
        ? byKind.team.get(key!)
        : row.scope === 'agent'
          ? byKind.agent.get(key!)
          : byKind.workspace.get(row.workspaceId);
    names.set(row.id, name ?? '');
  }
  return names;
}

const cents = (value: number) => Math.round(value * 100) / 100;

async function toDtos(rows: BudgetRow[], month: Month, projectIds?: number[]) {
  const [names, spends] = await Promise.all([
    targetNames(rows),
    Promise.all(rows.map((row) => budgetSpend(row, month, projectIds))),
  ]);
  return rows.map((row, index): BudgetDto => {
    const limit = num(row.monthlyLimitUsd);
    const spent = spends[index]!;
    return {
      id: row.id,
      scope: row.scope as BudgetScope,
      teamId: row.teamId,
      agentId: row.agentId,
      name: names.get(row.id) ?? '',
      monthlyLimitUsd: limit,
      spent,
      left: Math.max(0, limit - spent),
      usedUp: spent >= limit,
      createdAt: iso(row.createdAt),
      updatedAt: iso(row.updatedAt),
    };
  });
}

// Workspace first, then teams and agents, each by name.
const SCOPE_ORDER: Record<string, number> = { workspace: 0, team: 1, agent: 2 };

function sorted(dtos: BudgetDto[]): BudgetDto[] {
  return dtos.sort(
    (a, b) => SCOPE_ORDER[a.scope]! - SCOPE_ORDER[b.scope]! || a.name.localeCompare(b.name),
  );
}

export async function listBudgets(
  workspaceId: number,
  month = monthOf(),
  projectIds?: number[],
): Promise<BudgetDto[]> {
  const rows = await db
    .select()
    .from(agentBudget)
    .where(eq(agentBudget.workspaceId, workspaceId))
    .orderBy(asc(agentBudget.id));
  return sorted(await toDtos(rows, month, projectIds));
}

export async function workspaceOfTeam(teamId: number): Promise<number | null> {
  const [row] = await db
    .select({ workspaceId: team.workspaceId })
    .from(team)
    .where(eq(team.id, teamId));
  return row?.workspaceId ?? null;
}

// The budgets that apply to the work of a team: the workspace's, the team's and those of
// its agents.
export async function listTeamBudgets(
  teamId: number,
  month = monthOf(),
  projectIds?: number[],
): Promise<BudgetDto[]> {
  const workspaceId = await workspaceOfTeam(teamId);
  if (workspaceId == null) return [];
  const agents = db.select({ id: aiAgent.id }).from(aiAgent).where(eq(aiAgent.teamId, teamId));
  const rows = await db
    .select()
    .from(agentBudget)
    .where(
      and(
        eq(agentBudget.workspaceId, workspaceId),
        or(
          eq(agentBudget.scope, 'workspace'),
          eq(agentBudget.teamId, teamId),
          inArray(agentBudget.agentId, agents),
        ),
      ),
    );
  return sorted(await toDtos(rows, month, projectIds));
}

// The workspace's figures for the month: its budget's limit, what every team spent, what
// is left and the forecast, with the spend per day.
export async function workspaceSummary(
  workspaceId: number,
  budgets: BudgetDto[],
  month: Month,
  projectIds?: number[],
) {
  const days = await dailySpend(workspaceId, month, projectIds);
  const spent = days.reduce((total, day) => total + day.cost, 0);
  const limit = budgets.find((budget) => budget.scope === 'workspace')?.monthlyLimitUsd ?? null;
  return {
    spent,
    limit,
    left: limit == null ? null : Math.max(0, limit - spent),
    forecast: forecast(spent, month),
    dailySpend: days,
  };
}

export interface CreateBudget {
  scope: BudgetScope;
  teamId?: number;
  agentId?: number;
  monthlyLimitUsd: number;
}

async function oneDto(row: BudgetRow): Promise<BudgetDto> {
  return (await toDtos([row], monthOf()))[0]!;
}

// The team or the internal agent a budget names must belong to the workspace.
async function assertTarget(workspaceId: number, input: CreateBudget): Promise<void> {
  const ids = { team: input.teamId, agent: input.agentId };
  const wanted = input.scope === 'workspace' ? [] : [input.scope];
  for (const kind of ['team', 'agent'] as const) {
    if (wanted.includes(kind) !== (ids[kind] != null)) {
      throw new HttpError(
        400,
        wanted.includes(kind)
          ? `A ${kind} budget needs a ${kind}Id`
          : `A ${input.scope} budget takes no ${kind}Id`,
      );
    }
  }
  if (input.scope === 'team') {
    const [found] = await db
      .select({ id: team.id })
      .from(team)
      .where(and(eq(team.id, input.teamId!), eq(team.workspaceId, workspaceId)));
    if (!found) throw new HttpError(404, 'Team not found');
  }
  if (input.scope === 'agent') {
    const [found] = await db
      .select({ kind: aiAgent.kind })
      .from(aiAgent)
      .innerJoin(team, eq(team.id, aiAgent.teamId))
      .where(and(eq(aiAgent.id, input.agentId!), eq(team.workspaceId, workspaceId)));
    if (!found) throw new HttpError(404, 'Agent not found');
    if (found.kind !== 'internal') {
      throw new HttpError(400, 'Only an internal agent spends on models through the workspace');
    }
  }
}

export async function createBudget(
  workspaceId: number,
  input: CreateBudget,
  userId: string | null,
): Promise<BudgetDto> {
  await assertTarget(workspaceId, input);
  try {
    const [row] = await db
      .insert(agentBudget)
      .values({
        workspaceId,
        scope: input.scope,
        teamId: input.teamId ?? null,
        agentId: input.agentId ?? null,
        monthlyLimitUsd: cents(input.monthlyLimitUsd).toFixed(2),
        createdByUserId: userId,
      })
      .returning();
    return oneDto(row!);
  } catch (err) {
    if (pgErrorCode(err) === '23505') throw new HttpError(409, 'This target already has a budget');
    throw err;
  }
}

// The workspace a budget belongs to, for the guard of the routes that address it by id.
export async function budgetWorkspaceId(id: number): Promise<number | null> {
  const [row] = await db
    .select({ workspaceId: agentBudget.workspaceId })
    .from(agentBudget)
    .where(eq(agentBudget.id, id));
  return row?.workspaceId ?? null;
}

export async function updateBudget(
  id: number,
  input: { monthlyLimitUsd: number },
): Promise<BudgetDto | null> {
  const [row] = await db
    .update(agentBudget)
    .set({ monthlyLimitUsd: cents(input.monthlyLimitUsd).toFixed(2), updatedAt: new Date() })
    .where(eq(agentBudget.id, id))
    .returning();
  return row ? oneDto(row) : null;
}

export async function deleteBudget(id: number): Promise<boolean> {
  const [row] = await db.delete(agentBudget).where(eq(agentBudget.id, id)).returning();
  if (row) forgetSpend(row);
  return row != null;
}

// The spend each budget had when refusalFor last read it. A burst of runs inside the
// 60 seconds can go past the limit. The key holds the creation time, since ids restart
// when the test database is emptied.
const SPEND_TTL_MS = 60_000;
const spendCache = new Map<string, { spent: number; expires: number }>();

const cacheKey = (row: BudgetRow, month: Month) =>
  `${row.id}:${row.createdAt.getTime()}:${month.month}`;

function forgetSpend(row: BudgetRow): void {
  for (const key of spendCache.keys()) {
    if (key.startsWith(`${row.id}:${row.createdAt.getTime()}:`)) spendCache.delete(key);
  }
}

async function cachedSpend(row: BudgetRow, month: Month): Promise<number> {
  const key = cacheKey(row, month);
  const hit = spendCache.get(key);
  if (hit && hit.expires > Date.now()) return hit.spent;
  const spent = await budgetSpend(row, month);
  spendCache.set(key, { spent, expires: Date.now() + SPEND_TTL_MS });
  return spent;
}

const monthName = (month: Month) =>
  month.start.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

// The reason the work is refused when a budget that applies to it is used up: the
// workspace's, its team's or its agent's, checked in that order.
export async function refusalFor(work: InternalWork): Promise<string | null> {
  const workspaceId = await workspaceOfTeam(work.teamId);
  if (workspaceId == null) return null;
  const rows = await db
    .select()
    .from(agentBudget)
    .where(
      and(
        eq(agentBudget.workspaceId, workspaceId),
        or(
          eq(agentBudget.scope, 'workspace'),
          eq(agentBudget.teamId, work.teamId),
          eq(agentBudget.agentId, work.agentId),
        ),
      ),
    );
  if (rows.length === 0) return null;
  const month = monthOf();
  rows.sort((a, b) => SCOPE_ORDER[a.scope]! - SCOPE_ORDER[b.scope]!);
  for (const row of rows) {
    const limit = num(row.monthlyLimitUsd);
    const spent = await cachedSpend(row, month);
    if (spent < limit) continue;
    const name = (await targetNames([row])).get(row.id) ?? '';
    return (
      `The AI budget of ${row.scope} ${name} for ${monthName(month)} is used up ` +
      `(USD ${spent.toFixed(2)} of ${limit.toFixed(2)}).`
    );
  }
  return null;
}
