import { t } from 'elysia';

const baseEventFields = {
  assigned: t.Boolean(),
  mentioned: t.Boolean(),
  commented: t.Boolean(),
  state_changed: t.Boolean(),
};

const EventToggles = t.Object({
  ...baseEventFields,
  reacted: t.Boolean(),
  decision: t.Boolean(),
  project_update: t.Boolean(),
  digest: t.Boolean({
    description:
      'The daily brief and milestone alert. Read only from slackEvents of the defaults; never applies to inboxEvents.',
  }),
});

// A key added later and left out reads as its default, so a client that predates it still
// saves: on in the inbox; elsewhere off, except decision by email and Slack and digest by
// Slack.
const EventTogglesBody = t.Object({
  ...baseEventFields,
  reacted: t.Optional(t.Boolean()),
  decision: t.Optional(t.Boolean()),
  project_update: t.Optional(t.Boolean()),
  digest: t.Optional(t.Boolean()),
});

// inboxEvents decides which events create an inbox notification. Every event is on there
// by default. Turning one off leaves the other channels as they are.
export const NotificationPreferences = t.Object({
  inboxEvents: EventToggles,
  emailEvents: EventToggles,
  telegramEvents: EventToggles,
  slackEvents: EventToggles,
  pushEvents: EventToggles,
});

// Left out, inboxEvents keeps what is stored, so a client that predates it does not
// change the inbox.
const NotificationPreferencesBody = t.Object({
  inboxEvents: t.Optional(EventTogglesBody),
  emailEvents: EventTogglesBody,
  telegramEvents: EventTogglesBody,
  slackEvents: EventTogglesBody,
  pushEvents: EventTogglesBody,
});

// A PUT without inboxEvents, slackEvents or pushEvents keeps what the project sends there
// now, so a client that predates a channel does not turn it off.
export const ProjectNotificationPreferenceBody = t.Object({
  inboxEvents: t.Optional(EventTogglesBody),
  emailEvents: EventTogglesBody,
  telegramEvents: EventTogglesBody,
  slackEvents: t.Optional(EventTogglesBody),
  pushEvents: t.Optional(EventTogglesBody),
});

export const AccountNotificationPreferencesResponse = t.Object({
  defaults: NotificationPreferences,
  projects: t.Array(
    t.Object({
      id: t.Number(),
      name: t.String(),
      team: t.Object({ id: t.Number(), name: t.String() }),
      slackTeamId: t.Nullable(
        t.String({
          description: 'The Slack workspace its messages go to, null while Slack is off.',
        }),
      ),
      preferences: t.Nullable(NotificationPreferences, {
        description: 'Null while the project follows the defaults.',
      }),
    }),
  ),
});

export const AccountNotificationPreferencesPatch = t.Object({
  defaults: t.Optional(NotificationPreferencesBody),
  resetProjects: t.Optional(
    t.Boolean({
      description:
        'True returns every project to the defaults, archived ones and those the user left included. Applied before projects.',
    }),
  ),
  projects: t.Optional(
    t.Array(
      t.Object({
        projectId: t.Integer(),
        preferences: t.Nullable(NotificationPreferencesBody, {
          description: 'Null returns the project to the defaults.',
        }),
      }),
    ),
  ),
});
