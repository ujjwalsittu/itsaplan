# Moving from our Plane fork to It's a Plan: assessment

Date: 2026-11-26. Sources: itsaplan.dev pages, github.com/croffasia/itsaplan (v1.13.0, AGPL-3.0, docs/importing-from-plane.md, docs/coolify.md, source tree), and production Plane at plane.azeonics.com.

## What It's a Plan is

- Its own codebase, not a Plane fork: Bun + Turborepo, Elysia API, Next.js web, Drizzle + Postgres, RustFS object store, Mastra for agents. Six containers, no Redis, RabbitMQ or Celery.
- Community edition is AGPL-3.0 and its full source is public. Pro (and from 5 December, Team and Pro) is a paid license whose code is not in the public repo, so our fork can only carry Community.
- Not API-compatible with Plane: its own REST API, webhooks and an MCP server at /mcp with different tool names.

## What we use in production today

4 projects, 246 work items, 3 people plus 1 agent.

| Plane feature | Use in production | In It's a Plan Community? | Plane importer brings it? |
|---|---|---|---|
| Work items, states, labels, priority, dates, sub-items | everywhere | yes | yes |
| Comments with replies | yes | yes | yes |
| Attachments | some | yes | listed files only; images pasted in text are lost |
| Relations | some | blocks / relates / duplicates only | those three; start/finish-before are dropped |
| Cycles | 151 items | yes | yes |
| **Milestones** | **192 items in ~19 milestones (the main planning tool)** | **no** | **no** |
| **Modules** | 32 items | **no** | **no** |
| Epics / work item types | 3 epics | issue types yes, no epic concept | no (become plain issues) |
| Custom properties | little | custom fields yes | no |
| Pages (wiki) | 1 page | Docs yes | no |
| Initiatives | none | yes | n/a |
| Releases | none | no | n/a |
| Work logs | little | time tracking yes | no |
| Activity history, reactions, watchers | yes | yes | no |
| Templates | some | yes | no |
| Brief home (done / blocked / needs me), AI summary | daily | no (dashboards and inbox instead) | n/a |
| Decision requests and approvals | yes | no | n/a |
| Project updates and health, predicted finish | yes | health on initiatives only | n/a |
| Slack app (daily brief DM, due alerts, decision buttons) | yes | Slack notifications only | n/a |
| GitHub App (PR links, "Fixes" closes, state moves, issue sync) | yes | token-based, no App: PR, branch and commit links, draft/open/review/merge moves, review and check flags, two-way GitHub issue and comment sync ([git.md](../git.md)) | n/a |
| Agents as members, Claude cloud runs, run log, guardrails, loops | yes (P7) | own agent system: any model, external runner incl. Claude Code, schedules, traces, usage | n/a |
| Plane MCP tools used by every project's agents | yes, all repos | different MCP server and tool names | n/a |
| Ask, Triage, Meeting notes (P7) | new | agent chat covers some of it | n/a |
| Customers API (P7) | none yet | no (help desk is Pro) | n/a |

## Built here but not deployed (P8, 50 commits on `custom`)

Goals, portfolios, timeline dependencies and critical path, workload, rules engine and SLAs, workflows, recurring items, intake forms, Slack and email intake, customer pages and segments, issue timings. It's a Plan Community has a timeline view, dashboards with throughput and burn-up, auto-assign on state change, auto-archive and public read-only links. It has nothing for the rest; intake forms are Pro.

## What a move would take

1. **Data.** The built-in importer, run once per project, covers work items, comments, labels, cycles, three relation kinds and listed attachments. Everything marked "no" above needs our own migration script against its REST API: milestones, modules, epics, custom fields, pages, work logs and history. Milestones have no home in It's a Plan, so we must pick one: labels, initiatives, or a new feature in our fork.
2. **People.** Each person signs up (the first account becomes instance admin). The importer matches assignees and comment authors by email. The Builder agent becomes an It's a Plan agent.
3. **Settings and secrets.** It's a Plan keeps mail, AI keys, SSO and Slack in its admin UI, not in environment variables. Nothing carries over from Plane's environment; each one is entered again by an admin.
4. **Agents and other repos.** Every repo whose agents use the Plane MCP (OSMG, GRC, AxionIQ, this one) has to switch to It's a Plan's MCP and its tool names, and their CLAUDE.md files and IDs change.
5. **Features.** To match what we use today, our fork would need milestones, modules, epics, the Brief, decisions, project updates, and the Slack and GitHub automations we rely on, rebuilt in TypeScript. P8 would also be rebuilt there or dropped.

## Staging instance

- Coolify project "Project Management", service `itsaplan-staging` (v7wep0xfnp7vtherc7ifzred), on the same server as Plane.
- Images 1.13.0 (Community), telemetry off, cookie domain pinned to this server's sslip.io host.
- Web: https://web-v7wep0xfnp7vtherc7ifzred.13.126.112.186.sslip.io
- API: https://api-v7wep0xfnp7vtherc7ifzred.13.126.112.186.sslip.io
- Fork: https://github.com/ujjwalsittu/itsaplan (not yet changed or deployed from).
- Plane is untouched.
