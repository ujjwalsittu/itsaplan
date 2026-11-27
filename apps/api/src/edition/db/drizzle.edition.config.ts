import core from '../../../../../packages/db/drizzle.config';

// drizzle-kit is installed in packages/db, so the root scripts run it there and the paths
// below are relative to that folder. The core config loads the root .env. The table is the
// one migrate.ts records BUILD_MIGRATIONS_DIR in.
export default {
  ...core,
  schema: '../../apps/api/src/edition/db/schema.ts',
  out: '../../apps/api/src/edition/db/drizzle',
  migrations: { table: '__build_migrations', schema: 'drizzle' },
};
