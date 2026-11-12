# AGENTS.md

**dataembed** is an AI-native CRM on your Postgres: every table browsable and editable, one agent
that can do anything you can (the copilot, or yours over MCP), and views and plugins you reshape
live. One Next.js app on one typed backend (oRPC · better-auth · Drizzle · Postgres). This guide
for coding agents is meant to be run. `CLAUDE.md` holds the conventions and the decisions behind
them, `ARCHITECTURE.md` the design, `.env.example` every env key.

## Quickstart (headless)

```sh
pnpm install
pnpm bootstrap        # .env, a local Postgres (no Docker), the schema, the seeded dev user
pnpm dev:web          # → http://localhost:3000
```

`pnpm bootstrap` is safe to re-run. It writes `.env` (a fresh `BETTER_AUTH_SECRET`) when there is
none. `pnpm db:start` runs local Supabase as a native process, Postgres alone
(`packages/db/supabase/config.toml`), and writes `POSTGRES_URL` and `SAMPLE_DATABASE_URL` (a
`sample` database on the same server) into the gitignored `.env.local`, which wins over `.env`.
Then `pnpm db:push` and `pnpm db:seed`. `pnpm db:stop` keeps the data; `pnpm db:reset` rebuilds it
empty, pushes and seeds. The native runtime needs macOS 14+ on Apple silicon or Linux with glibc
2.35+. Elsewhere, set `POSTGRES_URL` to a Postgres 15+ of your own and run
`pnpm db:push && pnpm db:seed` (no sample without `SAMPLE_DATABASE_URL`).

Liveness: `curl -s -o /dev/null -w '%{http_code}\n' localhost:3000/auth/login` → `200`.

## Fresh clone & remote sessions

A clone has everything but `node_modules`, `.env` and `.env.local`.
`.codex/environments/environment.toml` runs `pnpm i` only: until `pnpm bootstrap` (or a
`POSTGRES_URL`), a sandbox runs `pnpm verify` and `pnpm build` but no authed or data flow. If
`turbo` fails with `Exec format error` in a small container, run
`npx turbo run <task> --concurrency=1`.

Headless auth: trade the seeded login for a session cookie for Playwright, agent-browser or curl.

```sh
curl -s -i -X POST localhost:3000/api/auth/sign-in/email \
  -H 'content-type: application/json' -H 'origin: http://localhost:3000' \
  -d '{"email":"dev@dataembed.local","password":"password123"}' | grep -i set-cookie
```

## Seeded login

```
dev@dataembed.local / password123
```

`pnpm db:seed` (`packages/service/src/seed.ts`) lets the address in from the waitlist and signs it
up, so the sign-up hook makes its workspace as it makes anyone's, then gives that workspace the
sample (companies, people and deals). Locally, sign-up is open while `OPERATOR_EMAILS` is unset.
With it set, sign up as an operator, verify the address (development logs the link) and approve
people on `/operator`, or invite them from Settings → Members.

A workspace's pages sit below its slug (`/<slug>/objects/companies`); `/workspaces` opens the
last one used. An oRPC call is `POST /api/orpc/<namespace>/<procedure>` with the cookie, an
`origin` header and a `{"json": …}` body whose input names the workspace (`"workspace":"<slug>"`).
External agents use `/api/mcp` over OAuth or with a workspace API key
(`Authorization: Bearer de_…`, made at `/<slug>/settings/ai`): scopes are `read`, `write` (a new
key's default) and `admin`, each including the one before.

## Verify a change end-to-end

Static gate (CI runs it too):

```sh
pnpm verify           # typecheck · lint · format · test
```

- **Tests** are `node:test` + tsx. Database suites run when `TEST_POSTGRES_URL` points at a
  Postgres with the schema pushed and skip otherwise; `TEST_DATASOURCE_URL` optionally points the
  data-source suites at a separate "customer" database. Never module-mock; never skip a test to get
  past a failure.
- **Counting.** `pnpm test` stops at the first failing package: use
  `pnpm exec turbo run test --continue`.
- **Route types.** `apps/web`'s typecheck runs `next typegen` first. A bare `tsc` there caches
  `PageProps` errors in `apps/web/.cache/tsbuildinfo.json` that outlive typegen: delete the file.
- **CI** (`.github/workflows/ci.yml`) adds a frozen-lockfile install, a schema push that a second
  must leave unchanged (`pnpm -F db push:check`) and `pnpm build`, which type-checks
  `apps/web/scripts/**`.

Runtime: `apps/web` is the only runtime surface; drive it with Playwright's Chromium or
`agent-browser`. Don't stop at typecheck: open the flow and look at it.

**The runtime suite.** `apps/web/scripts/runtime-checks.ts` runs 28 Playwright checks: plugins and
workspace plugins, the command menu, views, layers and boards, layouts, fields, CSV import, the
record peek, charts, the SQL console, data sources, the copilot, the waitlist, open pages taking
outside changes and mobile. A console error or hydration warning fails a check. Start `next dev`,
or `pnpm build` and `pnpm -F @repo/web build:agent` then `pnpm -F @repo/web start`, with `DATA_SOURCE_ALLOW_PRIVATE_HOSTS=true` and
`SAMPLE_DATABASE_URL`, then:

```sh
RUNTIME_ORIGIN=http://localhost:3000 pnpm -F @repo/web runtime:checks   # --only=4,24 for a subset
```

The suite reads the server's `POSTGRES_URL`, `SAMPLE_DATABASE_URL` and `OPERATOR_EMAILS`: with
operators set, it signs up the first, verifies it in the database and lets its people in. On
`next dev` with `AGENT_PLATFORM_FAKE=true`, AI runs on an in-memory agent: a thread echoes, a job
runs until Cancel. Production refuses data-source TLS off: CI's `runtime` job runs the suite on
`next start` invite-only, its `runtime-dev` job runs the MCP e2e on `next dev`, then restarts it
invite-only on the in-memory agent for checks 12, 11, 31 and 13 (data sources, AI, the waitlist,
the main workspace pages and every settings section once).
`RUNTIME_ARTIFACTS` names a folder for a failed check's screenshots and aria snapshots.

**Every agent tool.** `apps/web/scripts/mcp-e2e.ts` calls every MCP tool against a dev server the
way agents reach it: keys at each scope (the owner's and an admin's with admin, the default write,
read) and an app over OAuth that signs in three times (write as a 2025 client; read as a
2026-07-28 client, its writes refused; admin with a DPoP-bound token that mints a key). It needs
no model key. It fails when a tool goes uncalled, so a new procedure needs a step in
`scripts/mcp-e2e/mcp-leg.ts`. Use `pnpm -F web dev`, not `pnpm dev:web`: turbo passes a task only
the env `turbo.json` declares.

```sh
DATA_SOURCE_ALLOW_PRIVATE_HOSTS=true pnpm -F web dev
MCP_E2E_ORIGIN=http://localhost:3000 pnpm -F web mcp:e2e
```

Each run signs up from a client address of its own, connects a scratch schema of the dev
database (`mcp_e2e`, dropped at the end) and deletes the workspace it built.

**What a real model covers.** Nothing in CI calls Anthropic. Tests use the fake platform
(`packages/service/src/testing/fake-agent-platform.ts`); the e2e and the runtime suite hold the
app's side (which tools a caller gets, what waits for approval, what a write stores), never which
tool a model picks or what it writes. After a change to the agent, its tools or its sessions, the
owner runs `pnpm agent:smoke` (below). An agent session never does: it spends real tokens.

## The agent

Every AI job (a copilot thread, an AI fill, a web-search import, building a plugin) is a session
of one agent on Claude Managed Agents, defined in `agents/dataembed/` and reached only through
`packages/service/src/agent/platform.ts`. To run it for real, the owner:

1. **Applies it.** `pnpm agents:plan` shows what `ant apply` would change; `pnpm agents:apply`
   applies it. Never add `--force` or `--prune`: they replace or delete what the platform holds.
   Its ids go in `ANTHROPIC_AGENT_ID` and `ANTHROPIC_ENVIRONMENT_ID`, beside `ANTHROPIC_API_KEY`.
2. **Gives MCP a public address.** Sessions call `<AGENT_MCP_ORIGIN>/api/mcp` from Anthropic's
   side, so in development `AGENT_MCP_ORIGIN` is a tunnel to the dev server
   (`cloudflared tunnel --url http://localhost:3000`). The browser stays on localhost.
3. **Registers the webhook** at `<origin>/api/agent/webhook`, its signing key in
   `ANTHROPIC_WEBHOOK_SIGNING_KEY`. Without it, sessions move on when read and by the cron.
4. **Runs the cron.** `GET /api/cron/agent` with `Authorization: Bearer $CRON_SECRET`, every 15
   minutes on Vercel (`apps/web/vercel.json`); locally, `curl` it.

Then `pnpm agent:smoke` runs one thread: a read over MCP, a rename held as an approval, the
owner's approve, the rename stored.

## Platform matrix

| Surface                               | Dev command                | Agent-verifiable at runtime?                                 |
| ------------------------------------- | -------------------------- | ------------------------------------------------------------ |
| Web (Next.js, :3000)                  | `pnpm dev:web`             | **Yes** — Playwright / agent-browser                         |
| MCP + OpenAPI (`/api/mcp`, `/api/v1`) | runs inside `pnpm dev:web` | **Yes** — any MCP client, or `curl` with an API key          |
| AI (Claude Managed Agents)            | runs inside `pnpm dev:web` | On the in-memory agent only; for real, the owner's smoke run |

## Map

```
apps/web/src/app/
  (marketing)/         landing, about, contact, privacy, terms
  (auth)/              auth/* (login, register, password reset) · invite/[id] · oauth/ (an MCP
                       client's workspace picker and consent) · workspaces · operator (waitlist)
  (app)/[workspace]/   a workspace by slug: home · connect · objects/[slug] · sql · settings/*
  (docs)/docs/         fumadocs; content in apps/web/content/docs
  api/                 auth · orpc · v1 (OpenAPI) · mcp · agent (thread relay, webhook) · cron ·
                       search · markdown · [...path] (JSON 404)
  og/                  social cards for docs and prose pages
apps/web/src/plugins/  the plugin host, the in-app views, workspace plugins (ui-spec, frame)
apps/web/scripts/      runtime-checks · mcp-e2e · agent-smoke
agents/dataembed/      the Managed Agents agent and environment (`ant apply`)
packages/contract/     the oRPC contract: CRM schemas, layouts, layers, plugin manifests, UI spec
packages/service/      routers, auth, OAuth, data sources, records, activity, plugin runtime, the
                       agent seam, agent tools, MCP server, the sample, the waitlist
packages/plugin-sdk/   the plugin API (manifest · server · app · errors · contributions/* ·
                       read-state)
packages/bundled-plugins/ the composition root: each bundled plugin's manifest, server and app
packages/db/           Drizzle schema + client, local Supabase config
packages/ui/           shadcn base-vega components, the form kit, charts, AI components
packages/datagrid/     tablecn data grid (TanStack Table v9)
plugins/               core-fields · core-record · core-home · core-nav · postgres-source ·
                       crm-starter · kanban · copilot · ai-enrich · web-search ·
                       copilot-instructions
```

Adding a bundled plugin: ARCHITECTURE.md, Plugins.
