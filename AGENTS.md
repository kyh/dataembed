# AGENTS.md

**dataembed** is an AI-native CRM where everything is customizable: objects, fields and views;
the Postgres the records live in (ours, or **yours**); the agent working on them (the built-in
copilot, or **yours** over MCP); and the features, which ship as **plugins** on the same API core
uses. One Next.js app, one typed backend (oRPC · better-auth · Drizzle · Postgres) and a durable
[eve](https://www.npmjs.com/package/eve) copilot. `ARCHITECTURE.md` is the design; this file is
the tool-agnostic guide for coding agents — meant to be run, not just read. Claude also reads
`CLAUDE.md`; both point back here.

## Quickstart (headless)

There is no bootstrap script: you bring your own Postgres.

```sh
pnpm install
cp .env.example .env
# then edit .env:
#   POSTGRES_URL       → a Postgres you are already running
#   BETTER_AUTH_SECRET → openssl rand -base64 32
pnpm db:push          # push the Drizzle schema into that database
pnpm dev:web          # → http://localhost:3000
```

Liveness (no database needed — the auth pages don't touch it):

```sh
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3000/auth/login   # 200
```

Requires Node 24 and pnpm 12. There is no `db:seed`: every workspace bootstraps itself on first
load (a managed schema `ws_<id>` with People, Companies and Deals and a few sample rows).

## Fresh clone & remote sessions

Everything but `node_modules` and `.env` is committed. `.codex/environments/environment.toml`
runs `pnpm i` on clone — it does **not** provision a database, so a sandbox without Postgres can
run `pnpm verify` and `pnpm build` but not any authed or data flow. If `turbo` fails with
`Exec format error` in a small container, run tasks with `npx turbo run <task> --concurrency=1`.

## Database

`pnpm db:push` applies the schema as it is now (drizzle-kit compares indexes by name: an index
whose columns change gets a new name). CI pushes a fresh database, then `pnpm -F db push:check`
must report that a second push changes nothing.

**Record writes still being recorded.** A write whose change reached the source but whose
activity and Dataembed field values aren't booked yet has a row in `record_write_intent` (see
`packages/service/src/crm/bookkeeping-recovery.ts`): the sweep after the workspace's next request
(any page, `/api/v1`, MCP or copilot call, once the intent's one-minute lease ran out) books it,
retrying with a backoff of 30 s doubling to an hour for as long as the source transaction may have
committed (never dropped for how often it was tried). It drops an intent only when the source
rolled the transaction back (`[records] dropped a record write's intent: its source transaction
rolled back`, info) or when whether it committed can't be known: the source now answers from
another server or timeline (a failover to a replica, a restore), the transaction id is past the
commit-log horizon or was never assigned, or the plan doesn't parse (`[records] dropped a record
write's bookkeeping: <why>`, error, with the write id). A data source's settings page shows how
many of its writes wait (`pendingWrites`). A workspace's pending ones, with when each is due, how
often a sweep tried it and why it didn't land:

```sql
SELECT write_id, object_id, seq, seq_at, next_attempt_at, attempts, last_error
FROM record_write_intent
WHERE organization_id = '<workspace id>'
ORDER BY next_attempt_at;
```

**A record write that failed** (a 5xx: a timeout, a database that couldn't be reached, a COMMIT
whose outcome couldn't be confirmed, a bug) logs one line, `[records] <kind> of "<object>" failed
(<status>)` (the object JSON-quoted: until it was found, it is the caller's text), with its
`writeId` (the id its intent and `record_event.write_id` carry) and its cause chain: error codes
and our own messages, never values. A failure no code maps (a bug) answers
INTERNAL_SERVER_ERROR, so the route doesn't log it again. A refused one (a 4xx) is the caller's to
see and isn't logged.

**Plugins hear record events at least once.** A booking marks its events to announce
(`record_event.announce_at`, a two-minute lease) in its transaction and delivers them after its
COMMIT; the sweep delivers again any whose lease ran out (`announced <n> again` in its log line).
Handlers dedupe on `event.eventId` (ai-enrich passes it as its run's `key`).

## Login

**There is no seeded user.** Register through the UI at `/auth/register`, or over HTTP:

```sh
curl -s -i -X POST localhost:3000/api/auth/sign-up/email \
  -H 'content-type: application/json' -H 'origin: http://localhost:3000' \
  -d '{"email":"dev@dataembed.local","password":"password123","name":"Dev"}' | grep -i set-cookie
```

Sign-up creates the user's workspace (a better-auth organization) through the
`user.create.after` hook; the first `workspace.get` provisions its managed data source. Hand the
returned cookie to Playwright or `curl` for authenticated checks. External agents authenticate
with workspace API keys instead (`Authorization: Bearer de_…`, created at `/settings/ai`).

A second member, without a browser (every call carries the cookie and
`-H 'content-type: application/json' -H 'origin: http://localhost:3000'`):

1. As an owner or admin, `POST /api/auth/organization/invite-member` with
   `{"email":"…","role":"member"}` (or `"admin"`). The response's `id` is the invitation id; its
   accept link is `<origin>/invite/<id>` (without `RESEND_API_KEY`, development logs the email).
2. Sign up the invitee with that address, then, with their cookie,
   `POST /api/auth/organization/accept-invitation` with `{"invitationId":"<id>"}`. That workspace
   becomes their session's active one.
3. Switch workspaces with `POST /api/auth/organization/set-active` and `{"organizationId":"…"}`.
4. Read the team through oRPC: `POST /api/orpc/workspace/list` (your workspaces, `current` marks
   the active one), `workspace/members`, `workspace/invitations` (owners and admins) and
   `workspace/invitation` (`{"id":"<id>"}`, as the invitee sees it). Each takes `{"json": …}`
   (`{"json":null}` when there is no input).

## Environment

`.env` at the repo root; every app loads it via `dotenv -e ../../.env`. See `.env.example`.

| Key                                                      | Needed for                                                                        |
| -------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `POSTGRES_URL`                                           | **Required.** Our database: metadata, overlay, and every managed workspace.       |
| `BETTER_AUTH_SECRET`                                     | **Required.** Sessions; root for derived keys (agent tokens, run engine).         |
| `BETTER_AUTH_URL`                                        | **Required** off `localhost:$PORT` and Vercel: the auth origin (see below).       |
| `DATA_ENCRYPTION_KEY`                                    | Encrypts stored credentials. Set it in production (see below).                    |
| `AI_GATEWAY_API_KEY` / `AI_DEFAULT_MODEL`                | Default model access for workspaces that don't bring their own key.               |
| `EXA_API_KEY` · `PARALLEL_API_KEY` · `FIRECRAWL_API_KEY` | Deployment-wide fallbacks for the web-search plugin's per-workspace secrets.      |
| `DATA_SOURCE_ALLOW_PRIVATE_HOSTS`                        | `true` lets data sources (only) use private/loopback hosts. Development only.     |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`              | Shows and wires the GitHub sign-in button.                                        |
| `RESEND_API_KEY` / `EMAIL_FROM`                          | Password-reset (**required in production**) and invitation email; dev logs links. |
| `EVE_ORIGIN`                                             | Only for split self-hosted topologies (eve served from another origin).           |
| `AUTH_TRUSTED_PROXIES` / `AUTH_CLIENT_IP_HEADER`         | Self-hosted behind a proxy: which client IP the sign-in rate limits key on.       |

Missing keys disable a feature rather than crashing boot — `packages/service/src/env.ts` parses the
package's environment once, with a default or `optional()` for every key. Anything added there
must also go in `turbo.json`'s `globalEnv`, or turbo's cache hash ignores it.

- **No AI key** (neither `AI_GATEWAY_API_KEY` nor a workspace BYO key): AI attributes, web search
  planning and the copilot report "AI is not configured" instead of failing silently.
- **`DATA_ENCRYPTION_KEY` unset**: the one key is derived from `BETTER_AUTH_SECRET`; rotating the
  auth secret, or setting `DATA_ENCRYPTION_KEY` later, then makes stored data-source passwords,
  plugin secrets and BYO model keys unreadable (each has to be entered again). Set it from the
  start in production.
- **Connecting `127.0.0.1` as a data source** needs `DATA_SOURCE_ALLOW_PRIVATE_HOSTS=true`. It
  never opens page fetches (web search, AI fields reading a website) to private hosts.
- **Serving from another origin** (a tunnel, `next start` behind a proxy, a custom domain) needs
  `BETTER_AUTH_URL` set to that origin, or sign-up returns `INVALID_ORIGIN`. Behind a proxy, also
  set `AUTH_CLIENT_IP_HEADER` (a header the proxy overwrites with the client's address, such as
  `x-real-ip`) or `AUTH_TRUSTED_PROXIES` (its addresses or CIDR ranges, comma-separated), or the
  auth rate limits key on whatever `X-Forwarded-For` a client sends (production logs a warning
  at boot). Don't expose `next start` directly: it can't tell a client's `X-Forwarded-For` from a
  proxy's. Vercel needs neither.
- **Auth rate limits** are per client IP, counted in Postgres: sign-in 10/min, sign-up 5/min,
  password-reset requests 3 per 5 min, every other `/api/auth` path 100/min (a few account and
  invitation paths are stricter; session reads aren't counted).

## Verify a change end-to-end

Static gate:

```sh
pnpm verify           # typecheck · lint · format · test
```

- **CI runs the same gate.** `.github/workflows/ci.yml` installs with `--frozen-lockfile` (it
  fails when a pnpm patch no longer applies), then runs typecheck, lint, format, schema push,
  test and build on every PR; `pnpm verify` locally is the same minus the build.
- **Tests are `node:test` + tsx** in `packages/service`, `packages/datagrid`, `plugins/*` and
  `apps/web`. Database suites run when `TEST_POSTGRES_URL` points at a Postgres with the schema
  pushed (CI sets it) and skip otherwise; `TEST_DATASOURCE_URL` optionally points the
  external-source suites at a separate "customer" database. turbo passes both through to `test`. Never module-mock — test against a
  real Postgres.
- **Lint is a clean gate.** `oxlint.config.ts` extends the ultracite presets (`core`, `react`,
  `next`, `anti-slop`); every rule is an error. `no-await-in-loop` is the one deliberate override;
  `apps/web/agent/tools/**` keeps snake_case filenames because eve derives tool names from them.
  Prefer fixing code over `oxlint-disable`; when a rule is genuinely wrong for a line, disable that
  line with a `-- reason`.

Runtime — drive the real UI. Playwright and Chromium are available in most agent sandboxes
(`require("playwright")`, `chromium.launch()`); `agent-browser` works too where installed.
`apps/web` on :3000 is the only runtime surface:

1. Sign up (curl above), keep the cookie.
2. `/home` bootstraps the workspace; `/objects/companies` is the records grid (edit a cell,
   filter, sort, add a field, save a view); a row opens `/objects/companies/<id>`.
3. `/settings/data-sources` connects a Postgres (a local one needs
   `DATA_SOURCE_ALLOW_PRIVATE_HOSTS=true`), introspects it and imports tables as objects.
4. `/settings/plugins` enables plugins and stores their secrets; `/settings/ai` sets the model
   provider, creates API keys and shows the MCP endpoint.
5. External agents: `POST /api/mcp` (MCP over Streamable HTTP) and `/api/v1` (OpenAPI) with a
   workspace API key.

Don't stop at typecheck — open the flow and look at it.

### Social cards

`src/lib/page-metadata.ts` builds the marketing and docs pages' title, canonical, Open Graph and Twitter tags
(a page's `openGraph` replaces the root's whole object, site card included, so the builder
restates it). Docs pages get their own card from `app/og/docs/[...slug]/route.tsx`, plus
TechArticle + BreadcrumbList JSON-LD. Each doc's `lastModified` is hand-set in its frontmatter
(`lastModified: 2026-10-27`) and feeds the sitemap's lastmod, `og:modifiedTime` and the
TechArticle's `dateModified`; the schema in `source.config.ts` requires it, so a page without
one fails the build. Bump it when you change the page. Auth and invite pages and the
signed-in app (`(app)`) are `noindex`.

## Platform matrix

| Surface                               | Dev command                | Agent-verifiable at runtime?                           |
| ------------------------------------- | -------------------------- | ------------------------------------------------------ |
| Web (Next.js, :3000)                  | `pnpm dev:web`             | **Yes** — Playwright / agent-browser                   |
| MCP + OpenAPI (`/api/mcp`, `/api/v1`) | runs inside `pnpm dev:web` | **Yes** — any MCP client or `curl` with an API key     |
| eve copilot (`apps/web/agent`)        | runs inside `pnpm dev:web` | Only with a model key (gateway or a workspace BYO key) |

## Rules that matter

- **Contract first.** `@repo/contract` declares every procedure (zod inputs, type-only outputs as
  explicit DTOs). `@repo/service` implements it; clients import only `@repo/contract`.
- **One record service.** Routers, plugins, the copilot's tools and the MCP server all read and
  write records through `packages/service/src/crm/records.ts`, so scopes, validation, the overlay
  and the activity log apply to everyone. Never query a data source directly.
- **Tenancy.** Every app table is keyed by `organization_id` with composite
  `(organization_id, id)` foreign keys between workspace tables. Read the workspace from the
  verified principal (`requireWorkspace`), never from input.
- **Plugins never import `@repo/service` or `@repo/db`.** They get capabilities through
  `PluginContext` (`@repo/plugin-sdk/server`). Core types register through the same field-type
  registry plugin types do.
- **Customer databases.** No DDL against them, ever; read-only by default; every identifier comes
  from our metadata and every value is a bound parameter (`datasource/postgres/compile*.ts`).
- **Mutations go through oRPC or the better-auth client — never Next Server Actions.** Each
  mutation invalidates the specific query keys it affects (`orpc.<ns>.<proc>.key()`); there is no
  global invalidate-everything cache (see `apps/web/src/orpc/query-client.ts`).
- **Auth gating is per-page, on purpose.** Every protected page calls
  `requireUser("/literal-path")` itself (behind `<Suspense>`); `apps/web/src/proxy.ts` only adds an
  optimistic 307 to login when no session cookie is present, for the paths in
  `src/auth/protected-routes.ts` and its literal matcher. A new protected page goes in both.
- **Cache Components and Partial Prefetching are on** (`apps/web/next.config.ts`). Request data
  (`headers()`, the session, `params`, `searchParams`, `usePathname`) sits inside `<Suspense>`;
  route segment `dynamic`/`revalidate` exports are not allowed.
- **No `any`, no non-null `!`, no `as` casts** (a justified `// SAFETY:` comment is the
  exception). Kebab-case filenames. Model state so illegal states can't be represented.
- **`pnpm db:push` is destructive on a dirty database.** `pnpm db:push-remote` targets production;
  never run it from an agent session.
- **Dates.** Record and grid values use `formatDateForDisplay` from
  `@repo/datagrid/lib/data-grid-values` (the viewer's locale and time zone, 4-digit year).
  `apps/web/src/lib/format.ts` is for pinned-UTC text, such as an API key's expiry.

## Map

```
apps/web/src/app/
  (marketing)/      landing, privacy, terms
  (auth)/auth/      login · register · password-reset · password-update
  (auth)/invite/[id] accept an invitation
  (app)/            home · objects/[slug] (grid) · objects/[slug]/[recordId] · settings/*
  (docs)/docs/      fumadocs, content in apps/web/content/docs
  api/              auth · orpc · v1 (OpenAPI) · mcp · runs/[runId]/continue · search (docs)
apps/web/agent/     the eve copilot: instructions, tools, channel auth
packages/contract/  the oRPC contract + shared CRM schemas (values, filters, views, attributes)
packages/service/   routers, auth, data sources, record service, plugin runtime, run engine,
                    AI model factory, API keys, agent tools, MCP server
packages/plugin-sdk/ plugin authoring API (manifest · server · app)
packages/db/        Drizzle schema + client
packages/ui/        shadcn base-vega components + AI components (components/ai)
packages/datagrid/  tablecn data grid (TanStack Table v9)
plugins/            web-search · ai-enrich · copilot-instructions
```

`CLAUDE.md` carries the Claude-specific conventions and the short command list.
