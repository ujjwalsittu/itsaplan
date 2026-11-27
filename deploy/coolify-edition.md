# Coolify stack for our edition

The staging service is built from `docker-compose.coolify-images.yml`. Every service runs this
fork's images, `ghcr.io/ujjwalsittu/itsaplan-<service>`, which hold the edition entries; the
compose file selects them. `.github/workflows/custom-images.yml` publishes `:custom` for the
`custom` branch and a `custom-v*` tag for a release tag, and no `:latest`. Make these changes to
the service's compose, then redeploy.

| Service   | Change                                                                                      |
| --------- | ------------------------------------------------------------------------------------------- |
| `migrate` | `image: ghcr.io/ujjwalsittu/itsaplan-api:${VERSION:-custom}`; add `BUILD_MIGRATIONS_DIR=apps/api/src/edition/db/drizzle` to `environment` |
| `api`     | `image: ghcr.io/ujjwalsittu/itsaplan-api:${VERSION:-custom}`; `command: ['bun', 'run', 'apps/api/src/edition/index.ts']` |
| `worker`  | `image: ghcr.io/ujjwalsittu/itsaplan-worker:${VERSION:-custom}`; add `command: ['bun', 'run', 'apps/worker/src/edition/index.ts']` |
| `bot`     | `image: ghcr.io/ujjwalsittu/itsaplan-bot:${VERSION:-custom}`                                 |
| `web`     | `image: ghcr.io/ujjwalsittu/itsaplan-web:${VERSION:-custom}`                                 |

- Set `VERSION` to a `custom-v*` tag to pin a deploy. Left unset, the services run `:custom`, the
  latest build of the `custom` branch.
- `migrate` keeps `command: ['bun', 'run', 'packages/db/src/migrate.ts']`. The variable makes it
  apply our migrations after the core's, under the same lock and backup.
- `api` replaces `apps/api/src/index.ts`. `worker` has no `command` today, so the image CMD
  (`apps/worker/src/index.ts`) runs until one is added.
- `bot` and `web` keep their commands. `web` loads the edition at build time through the `@/cloud`
  path.
- Do not set `BUILD_MIGRATIONS_DIR` on `api`: the migrate service has already run.
