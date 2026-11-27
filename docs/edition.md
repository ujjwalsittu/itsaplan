# Our edition

This fork adds its own features as an edition. The edition is loaded through the hooks the
Community code exposes, and its code is kept in `edition/` folders, so an upstream merge touches
few of our lines.

## How the edition loads

| Part     | Entry                                | How it is selected                                        |
| -------- | ------------------------------------ | --------------------------------------------------------- |
| web      | `apps/web/src/edition/index.ts`      | the `@/cloud` path in `apps/web/tsconfig.json`            |
| api      | `apps/api/src/edition/index.ts`      | run this file instead of `apps/api/src/index.ts`          |
| worker   | `apps/worker/src/edition/index.ts`   | run this file instead of `apps/worker/src/index.ts`       |
| database | `apps/api/src/edition/db/drizzle`    | `BUILD_MIGRATIONS_DIR`, or `db:migrate:edition`            |

- **web.** `edition/index.ts` re-exports `../ce` and then exports our replacements. A name we
  export replaces the Community one; every other name keeps its Community part, including names
  upstream adds later. Both `tsc` and `next build` read the tsconfig path. `CLOUD_UI_ENTRY` still
  overrides it for the bundle.
- **api.** `edition/app.ts` imports `edition/extensions.ts` first, then the core app, and mounts
  `editionRoutes` from `edition/routes.ts`. `edition/index.ts` starts what `src/index.ts` starts.
  The test preload imports `edition/app.ts`, so the whole api suite runs against the edition app.
- **worker.** `edition/index.ts` registers our import sources, then calls `startWorkers()`.

`bun run dev` runs the Community api and worker entries. `bun run dev:edition` runs the edition
api and worker entries, with web and bot, in watch mode, so local development matches the deploys.
It is defined only in the root `package.json`.

Deploys select the entries with `command:`, not in the Dockerfiles:
`docker compose -f docker-compose.yml -f docker-compose.edition.yml up -d` for compose, and
`deploy/coolify-edition.md` for the Coolify stack. Every service runs this fork's images,
`ghcr.io/ujjwalsittu/itsaplan-<service>`, built by `.github/workflows/custom-images.yml`. The
workflow publishes `:custom` for the `custom` branch and a `custom-v*` tag for a release tag, and
no `:latest`. The overlay uses `${VERSION:-custom}`; set `VERSION` to a `custom-v*` tag to pin a
deploy.

## Tests

- The api suite loads the edition app. The three tests that start a subprocess
  (`mcp/__tests__/integration/discovery-public-url`, `auth-urls`, `host-cookie`) import the core
  app, not the edition's.
- The worker and bot suites do not load our extensions.
- Docker gate: `docker compose -f docker-compose.test.yml -f docker-compose.test.edition.yml run --rm api-test`.

## Where code goes

- web: components and hooks under `apps/web/src/edition/`, exported from its `index.ts` under the
  `@/cloud` name they replace. Our strings are in the `edition` namespace:
  `apps/web/src/edition/messages/<locale>.json`, one file per language with the same keys.
- api: routes chained on `editionRoutes` or in plugins it `.use()`s; every `set*` call,
  `extendAuth`, `setPermissionExtensions` and `setExtraIntegrations` in `edition/extensions.ts`.
  Code under `apps/api/src/edition/` can use the `#shared/*` and `#modules/*` imports.
- worker: `registerImportSource(...)` calls in `apps/worker/src/edition/index.ts`, before
  `startWorkers()`.
- An upstream file is edited only where no hook exists.

## Migrations

Our tables are in `apps/api/src/edition/db/schema.ts`, never in `packages/db/src/schema`. They may
reference core tables from `@repo/db/schema`. Our migrations are in
`apps/api/src/edition/db/drizzle` and are recorded in `drizzle.__build_migrations`, apart from the
core's `drizzle.__drizzle_migrations`.

| Command                       | What it does                                                    |
| ----------------------------- | --------------------------------------------------------------- |
| `bun run db:generate:edition` | writes SQL for a change to our schema                           |
| `bun run db:migrate`          | applies the core migrations to the dev database                 |
| `bun run db:migrate:edition`  | applies ours to the dev database                                |
| `bun run db:migrate:test`     | applies both to the test database through `BUILD_MIGRATIONS_DIR` |

Locally, run `bun run db:migrate` and then `bun run db:migrate:edition`.

`packages/db/src/migrate.ts`, the migrate step of every deploy, applies the folder named by
`BUILD_MIGRATIONS_DIR` after the core's, under the same lock and backup. Set
`BUILD_MIGRATIONS_DIR=apps/api/src/edition/db/drizzle` in `.env` and `.env.test`. The path is
relative to the repository root, which is also the working directory of the images.
`scripts/setup.ts` does not write the variable: after running it, uncomment the edition line in
`.env` and add the same line to `.env.test` (`.env.test.example` has it).

## Adding a feature

1. Find the hook it plugs into: an `@/cloud` export (`apps/web/src/ce/index.ts`), or a `set*`
   setter in the api, the worker or a package.
2. web: add the replacement under `apps/web/src/edition/` and export it from `index.ts`. Add its
   strings to all 14 message files.
3. api: add the routes to `editionRoutes` and the setter calls to `extensions.ts`.
4. Tables: edit `edition/db/schema.ts`, run `bun run db:generate:edition`, then
   `bun run db:migrate && bun run db:migrate:edition && bun run db:migrate:test`.
5. Tests go in `__tests__/` folders under the edition folder and run with the app's suite.
