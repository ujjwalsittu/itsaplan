# Coolify stack for our edition

The staging service is built from `docker-compose.coolify-images.yml`. The images
(`ghcr.io/<owner>/itsaplan-<service>`) hold the edition entries; the compose file selects them.
Make these changes to the service's compose, then redeploy.

| Service   | Change                                                                          |
| --------- | ------------------------------------------------------------------------------- |
| `migrate` | add `BUILD_MIGRATIONS_DIR=apps/api/src/edition/db/drizzle` to `environment`     |
| `api`     | `command: ['bun', 'run', 'apps/api/src/edition/index.ts']`                       |
| `worker`  | add `command: ['bun', 'run', 'apps/worker/src/edition/index.ts']`                |

- `migrate` keeps `command: ['bun', 'run', 'packages/db/src/migrate.ts']`. The variable makes it
  apply our migrations after the core's, under the same lock and backup.
- `api` replaces `apps/api/src/index.ts`. `worker` has no `command` today, so the image CMD
  (`apps/worker/src/index.ts`) runs until one is added.
- `bot` and `web` are unchanged. `web` loads the edition at build time through the `@/cloud` path.
- Do not set `BUILD_MIGRATIONS_DIR` on `api`: the migrate service has already run.
