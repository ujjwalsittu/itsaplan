import { t } from 'elysia';

const cost = t.Nullable(
  t.Number({ description: 'USD; null until a model call of the group could be priced.' }),
);

export const AgentAnalyticsExtrasResponse = t.Object({
  from: t.String(),
  to: t.String(),
  byPerson: t.Array(
    t.Object({
      userId: t.String(),
      name: t.String(),
      runs: t.Number(),
      inputTokens: t.Number(),
      outputTokens: t.Number(),
      cost,
    }),
    { description: "The run's initiator: the person it works for, or who chatted." },
  ),
  byTrigger: t.Array(
    t.Object({
      trigger: t.String({
        description:
          'What started the run: mention, delegation, manual, api, field, status, event, ' +
          'schedule or chat; unknown when the trace names none.',
      }),
      runs: t.Number(),
      cost,
    }),
  ),
  bySchedule: t.Array(
    t.Object({
      scheduleId: t.Number(),
      name: t.String(),
      runs: t.Number(),
      failures: t.Number(),
      cost,
    }),
  ),
  tools: t.Array(t.Object({ tool: t.String(), calls: t.Number(), failures: t.Number() }), {
    description: 'The 20 tools called most.',
  }),
  runTime: t.Array(
    t.Object({
      day: t.String({ description: 'The start of the bucket: an hour for a window of a day.' }),
      medianMs: t.Number(),
      p95Ms: t.Number(),
    }),
  ),
});
