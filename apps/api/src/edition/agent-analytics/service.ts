import { agentSchedule, db, user } from '@repo/db';
import { inArray, sql } from 'drizzle-orm';
import { iso, num } from '#shared/lib';
import {
  analyticsWindow,
  ownPrices,
  tracedRuns,
  type AnalyticsScope,
} from '#modules/agents/core/runtime/analytics';
import { estimateCost, longInputSizes } from '#modules/agents/core/runtime/model-pricing';
import { spansTableExists } from '#modules/agents/core/runtime/store';
import type { AgentAnalyticsExtrasResponse } from './model';

type Extras = (typeof AgentAnalyticsExtrasResponse)['static'];

const TOOL_LIMIT = 20;

// The runs of the window with who they are for, what started them and their schedule. A
// queued run's initiator and trigger are read from its `agent_run` row; a chat run names the
// person who chatted (`chatted_by`) and has no row. A run whose row is gone keeps the trigger
// on its trace.
function taggedRuns(scope: AnalyticsScope, from: Date) {
  return sql`
    runs AS (${tracedRuns(scope, from)}),
    tagged AS (
      SELECT runs.trace_id,
             runs.started_at,
             runs.ended_at,
             runs.failed,
             coalesce(ar.requested_by_user_id, runs.metadata->>'userId') AS person,
             runs.metadata->>'userId' AS chatted_by,
             coalesce(ar.trigger, runs.metadata->>'trigger',
                      CASE WHEN runs.metadata ? 'userId' THEN 'chat' END) AS trigger,
             CASE WHEN runs.metadata->>'scheduleId' ~ '^[0-9]+$'
                  THEN (runs.metadata->>'scheduleId')::int END AS schedule_id
        FROM runs
        LEFT JOIN agent_run ar
          ON ar.id = CASE WHEN runs.metadata->>'runId' ~ '^[0-9]{1,9}$'
                          THEN (runs.metadata->>'runId')::int END
    )`;
}

type GroupKey = {
  person: string | null;
  chatted_by: string | null;
  trigger: string | null;
  schedule_id: number | null;
};

type CallRow = GroupKey & {
  provider: string | null;
  model: string | null;
  calls: number;
  input_tokens: unknown;
  output_tokens: unknown;
  cache_read: unknown;
  cache_write: unknown;
};

type RunRow = GroupKey & { runs: number; failures: number };

type TimeRow = { day: unknown; median_ms: unknown; p95_ms: unknown };

// The model calls of the window, split by the input band one call reaches, so a sum is
// priced as getAgentAnalytics prices it.
async function calls(scope: AnalyticsScope, from: Date): Promise<CallRow[]> {
  const sizes = sql.join(
    longInputSizes().map((size) => sql`${size}`),
    sql`, `,
  );
  const rows = await db.execute(sql`
    WITH ${taggedRuns(scope, from)}
    SELECT tagged.person,
           tagged.chatted_by,
           tagged.trigger,
           tagged.schedule_id,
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
      JOIN tagged ON tagged.trace_id = s."traceId"
     WHERE s."spanType" = 'model_inference'
     GROUP BY 1, 2, 3, 4, 5, 6, 7
  `);
  return rows as unknown as CallRow[];
}

// The runs per group and the run time per bucket, from one pass over the runs. The
// median and 95th percentile cover the runs that ended; a bucket where none ended is left out.
async function runsAndTime(
  scope: AnalyticsScope,
  from: Date,
  bucket: 'hour' | 'day',
): Promise<{ runs: RunRow[]; runTime: Extras['runTime'] }> {
  const rows = (await db.execute(sql`
    WITH ${taggedRuns(scope, from)},
    timed AS (
      SELECT tagged.*,
             date_trunc(${bucket}::text, started_at) AS bucket_start,
             extract(epoch FROM ended_at - started_at) * 1000 AS ms
        FROM tagged
    )
    SELECT GROUPING(bucket_start) = 0 AS is_time,
           person, chatted_by, trigger, schedule_id,
           bucket_start AS day,
           count(*)::int AS runs,
           count(*) FILTER (WHERE failed)::int AS failures,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY ms) AS median_ms,
           percentile_cont(0.95) WITHIN GROUP (ORDER BY ms) AS p95_ms
      FROM timed
     GROUP BY GROUPING SETS ((person, chatted_by, trigger, schedule_id), (bucket_start))
     ORDER BY bucket_start
  `)) as unknown as (RunRow & TimeRow & { is_time: boolean })[];
  return {
    runs: rows.filter((row) => !row.is_time),
    runTime: rows
      .filter((row) => row.is_time && row.median_ms != null)
      .map((row) => ({
        day: iso(row.day instanceof Date ? row.day : new Date(String(row.day))),
        medianMs: Math.round(num(row.median_ms)),
        p95Ms: Math.round(num(row.p95_ms)),
      })),
  };
}

// A tool span is named after the tool in `entityName`; an older one only in its name.
async function tools(scope: AnalyticsScope, from: Date): Promise<Extras['tools']> {
  const rows = await db.execute(sql`
    WITH runs AS (${tracedRuns(scope, from)})
    SELECT coalesce(s."entityName", s.name) AS tool,
           count(*)::int AS calls,
           count(*) FILTER (WHERE s.error IS NOT NULL)::int AS failures
      FROM mastra_ai_spans s
      JOIN runs ON runs.trace_id = s."traceId"
     WHERE s."spanType" IN ('tool_call', 'mcp_tool_call')
     GROUP BY 1
     ORDER BY calls DESC, tool
     LIMIT ${TOOL_LIMIT}
  `);
  return rows as unknown as Extras['tools'];
}

function entryOf<K, V>(map: Map<K, V>, key: K, init: () => V): V {
  let entry = map.get(key);
  if (!entry) {
    entry = init();
    map.set(key, entry);
  }
  return entry;
}

function addCost(entry: { cost: number | null }, cost: number | null) {
  if (cost != null) entry.cost = (entry.cost ?? 0) + cost;
}

// The panels below the agent dashboard over the same scope and window: by person, by
// trigger, by schedule, tools and run time. A run with no initiator, the project's own work,
// is in no person's figures; a run of no schedule in none of the schedules'. With `chatViewer`
// set, a chat run is in the person figures only when that viewer chatted, as its trace is.
export async function getAgentAnalyticsExtras(
  scope: AnalyticsScope,
  days: number,
  chatViewer?: string,
): Promise<Extras> {
  const window = analyticsWindow(days);
  const result: Extras = {
    from: iso(window.from),
    to: iso(window.to),
    byPerson: [],
    byTrigger: [],
    bySchedule: [],
    tools: [],
    runTime: [],
  };
  if (scope.teamIds.length === 0 || scope.projectIds?.length === 0) return result;
  if (!(await spansTableExists())) return result;

  const [callRows, { runs: runRows, runTime }, toolRows, own] = await Promise.all([
    calls(scope, window.from),
    runsAndTime(scope, window.from, window.bucket),
    tools(scope, window.from),
    ownPrices(scope),
  ]);
  const personOf = (row: GroupKey) =>
    chatViewer !== undefined && row.chatted_by != null && row.chatted_by !== chatViewer
      ? null
      : row.person;

  const personIds = [...new Set(runRows.map(personOf).filter((id) => id != null))];
  const scheduleIds = [
    ...new Set(runRows.map((row) => row.schedule_id).filter((id) => id != null)),
  ];
  const [people, schedules] = await Promise.all([
    personIds.length
      ? db.select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, personIds))
      : [],
    scheduleIds.length
      ? db
          .select({ id: agentSchedule.id, name: agentSchedule.name })
          .from(agentSchedule)
          .where(inArray(agentSchedule.id, scheduleIds))
      : [],
  ]);
  const personNames = new Map(people.map((row) => [row.id, row.name]));
  const scheduleNames = new Map(schedules.map((row) => [row.id, row.name]));

  const byPerson = new Map<string, Extras['byPerson'][number]>();
  const byTrigger = new Map<string, Extras['byTrigger'][number]>();
  const bySchedule = new Map<number, Extras['bySchedule'][number]>();
  // A deleted person or schedule keeps its figures under an empty name.
  const person = (id: string) =>
    entryOf(byPerson, id, () => ({
      userId: id,
      name: personNames.get(id) ?? '',
      runs: 0,
      inputTokens: 0,
      outputTokens: 0,
      cost: null,
    }));
  const trigger = (key: string | null) =>
    entryOf(byTrigger, key ?? 'unknown', () => ({
      trigger: key ?? 'unknown',
      runs: 0,
      cost: null,
    }));
  const schedule = (id: number) =>
    entryOf(bySchedule, id, () => ({
      scheduleId: id,
      name: scheduleNames.get(id) ?? '',
      runs: 0,
      failures: 0,
      cost: null,
    }));

  for (const row of runRows) {
    const personId = personOf(row);
    if (personId != null) person(personId).runs += row.runs;
    trigger(row.trigger).runs += row.runs;
    if (row.schedule_id != null) {
      const entry = schedule(row.schedule_id);
      entry.runs += row.runs;
      entry.failures += row.failures;
    }
  }

  for (const row of callRows) {
    const usage = {
      inputTokens: num(row.input_tokens),
      outputTokens: num(row.output_tokens),
      cacheReadTokens: num(row.cache_read),
      cacheWriteTokens: num(row.cache_write),
    };
    const cost =
      row.provider && row.model
        ? estimateCost(row.provider, row.model, usage, row.calls, own)
        : null;
    const personId = personOf(row);
    if (personId != null) {
      const entry = person(personId);
      entry.inputTokens += usage.inputTokens;
      entry.outputTokens += usage.outputTokens;
      addCost(entry, cost);
    }
    addCost(trigger(row.trigger), cost);
    if (row.schedule_id != null) addCost(schedule(row.schedule_id), cost);
  }

  result.byPerson = [...byPerson.values()].sort((a, b) => b.runs - a.runs);
  result.byTrigger = [...byTrigger.values()].sort((a, b) => b.runs - a.runs);
  result.bySchedule = [...bySchedule.values()].sort((a, b) => b.runs - a.runs);
  result.tools = toolRows;
  result.runTime = runTime;
  return result;
}
