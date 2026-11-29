// The tables of our edition. They import core tables from `@repo/db/schema` for foreign keys
// and never re-export them; they never go in packages/db/src/schema.
import { sql } from 'drizzle-orm';
import {
  check,
  integer,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  unique,
} from 'drizzle-orm/pg-core';
import { aiAgent, team, user, workspace } from '@repo/db/schema';

// A monthly limit on what the internal agents of a workspace, one team of it or one agent
// spend on models. One budget per target.
export const agentBudget = pgTable(
  'agent_budget',
  {
    id: serial('id').primaryKey(),
    workspaceId: integer('workspace_id')
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    scope: text('scope').notNull(),
    teamId: integer('team_id').references(() => team.id, { onDelete: 'cascade' }),
    agentId: integer('agent_id').references(() => aiAgent.id, { onDelete: 'cascade' }),
    monthlyLimitUsd: numeric('monthly_limit_usd', { precision: 12, scale: 2 }).notNull(),
    createdByUserId: text('created_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'agent_budget_scope_check',
      sql`(${t.scope} = 'workspace' AND ${t.teamId} IS NULL AND ${t.agentId} IS NULL)
        OR (${t.scope} = 'team' AND ${t.teamId} IS NOT NULL AND ${t.agentId} IS NULL)
        OR (${t.scope} = 'agent' AND ${t.agentId} IS NOT NULL AND ${t.teamId} IS NULL)`,
    ),
    check('agent_budget_limit_check', sql`${t.monthlyLimitUsd} > 0`),
    unique('agent_budget_target_unique')
      .on(t.workspaceId, t.scope, t.teamId, t.agentId)
      .nullsNotDistinct(),
  ],
);
