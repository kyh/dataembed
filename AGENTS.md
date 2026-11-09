# AGENTS.md

**dataembed** is an AI-native CRM where everything is customizable: objects, fields and views;
the Postgres the records live in (ours, or **yours**); the agent working on them (the built-in
copilot, or **yours** over MCP); and the features, which ship as **plugins** on the same API core
uses. One Next.js app, one typed backend (oRPC · better-auth · Drizzle · Postgres) and a durable
[eve](https://www.npmjs.com/package/eve) copilot. `ARCHITECTURE.md` is the design; this file is
the tool-agnostic guide for coding agents — meant to be run, not just read. Claude also reads
`CLAUDE.md`; both point back here.

## Quickstart (headless)

```sh
pnpm install
pnpm bootstrap        # .env, a local Postgres (no Docker), the schema, the seeded dev user
pnpm dev:web          # → http://localhost:3000, log in as dev@dataembed.local / password123
```

`pnpm bootstrap` is safe to re-run. It writes `.env` (a fresh `BETTER_AUTH_SECRET`) when there is
none, then `pnpm db:start` runs local Supabase as a native process: Postgres alone
(`packages/db/supabase/config.toml`, port 54522), its URL written into the gitignored `.env.local`,
which wins over `.env`. Then `pnpm db:push` and `pnpm db:seed`. `pnpm db:stop` stops it, keeping
its data; `pnpm db:reset` rebuilds it empty, pushes and seeds again. The native runtime needs
macOS 14+ on Apple silicon or Linux with glibc 2.35+. Elsewhere, set `POSTGRES_URL` in `.env` to a
Postgres (15+) of your own (see `.env.example`) and run `pnpm db:push && pnpm db:seed`.

Liveness (no database needed — the auth pages don't touch it):

```sh
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3000/auth/login   # 200
```

Requires Node 24, pnpm 12 and PostgreSQL 15+ for our own database (the `layout` table's unique key
is `NULLS NOT DISTINCT`). `pnpm db:seed` (`packages/service/src/seed.ts`) only signs up the dev
user: their workspace is set up as every workspace is when it is made (a managed schema `ws_…`
with People, Companies and Deals, a few sample rows and a Pipeline board of deals by stage).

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
activity and Dataembed field values aren't booked yet (what a `RECORDING_DELAYED` warning tells
its caller) has a row in `record_write_intent`
(`packages/service/src/crm/bookkeeping-recovery.ts`): the sweep after the workspace's next request
(any page, `/api/v1`, MCP or copilot call, once the intent's one-minute lease ran out) books it,
retrying with a backoff of 30 s doubling to an hour for as long as the source transaction may have
committed (never dropped for how often it was tried). It drops an intent only when the source
rolled the transaction back (`[records] dropped a record write's intent: its source transaction
rolled back`, info), when whether it committed can't be known (the source now answers from
another server or timeline: a failover to a replica, a restore; or the transaction id is past
the commit-log horizon or was never assigned), or when its plan doesn't parse (`[records] dropped
a record write's bookkeeping: <why>`, error, with the write id). A data source's settings page
shows how many of its writes wait (`pendingWrites`). A workspace's pending ones, with when each is
due, how often a sweep tried it and why it didn't land:

```sql
SELECT write_id, object_id, seq, seq_at, next_attempt_at, attempts, last_error
FROM record_write_intent
WHERE organization_id = '<workspace id>'
ORDER BY next_attempt_at;
```

**A record write that failed** (a 5xx: a timeout, a database that couldn't be reached, a COMMIT
whose outcome couldn't be confirmed (`OUTCOME_UNKNOWN`, 502), a bug) logs one line,
`[records] <kind> of "<object>" failed (<status>)` (the object JSON-quoted: until it was found, it
is the caller's text), with its `writeId` (the id its intent and `record_event.write_id` carry) and
its cause chain: error codes and our own messages, never values. Our database unavailable
(connections refused or dropped, out of connections, shutting down; a managed source's included)
answers SERVICE_UNAVAILABLE (503), as an outage; any other failure no code maps (a bug) answers
INTERNAL_SERVER_ERROR. Either way the route doesn't log it again. A refused one (a 4xx) is the
caller's to see and isn't logged.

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

Sign-up creates the user's workspace (a better-auth organization row) through the
`user.create.after` hook, set up at once: its managed data source with People, Companies and
Deals and their sample records. Hand the returned cookie to Playwright or `curl` for
authenticated checks. Every page of a workspace sits below its slug (`/<slug>/objects/companies`);
`/workspaces` opens the one used last, and `workspace/list` (`POST /api/orpc/workspace/list`,
`{"json":{}}`) names each with its `slug`. External agents authenticate over OAuth (an MCP client
adds `<origin>/api/mcp` and signs in) or with workspace API keys (`Authorization: Bearer de_…`,
created at `/<slug>/settings/ai`).

The workspace and its team change through oRPC (`workspace.*`, `packages/service/src/crm/team.ts`);
better-auth's `/api/auth/organization/*` and `/api/auth/admin/*` endpoints are disabled and
answer 404. A second member, without a browser (every call is a
`POST /api/orpc/workspace/<procedure>` with the cookie,
`-H 'content-type: application/json' -H 'origin: http://localhost:3000'`, a `{"json": …}` body,
`{"json":{}}` when there is no input, and — for a call in a workspace, as a page of it sends —
its slug in the input, `"workspace":"<slug>"`; without it such a call is BAD_REQUEST, and with a
workspace you aren't a member of FORBIDDEN):

1. As an owner or admin, `invite` with `{"json":{"email":"…","role":"member","workspace":"<slug>"}}`
   (or `"admin"`).
   The answer's `json.invitation.id` is the invitation id; its accept link is
   `<origin>/invite/<id>` (without `RESEND_API_KEY`, development logs the email).
2. Sign up the invitee with that address, then, with their cookie, `acceptInvitation` with
   `{"json":{"id":"<id>"}}` (no `workspace`: it acts outside one). The answer's
   `json.workspace.slug` is the workspace they joined.
3. Act in either workspace by naming its slug as `workspace`; `list` names them all.
4. Read the team with `members`, `invitations` (owners and admins) and `invitation`
   (`{"json":{"id":"<id>"}}`, as the invitee sees it). `updateMemberRole` and `removeMember` name
   the member by email (`{"json":{"email":"…","role":"admin","workspace":"<slug>"}}`); `leave` ends your own
   membership.

Who may call each procedure is declared on the contract (`access` meta,
`packages/contract/src/access.ts`), and its rules are pinned by
`packages/contract/src/access.test.ts` (which writes are `irreversible`, which take secrets). A
procedure agents may call
(`callers: "agents"`) is an MCP and copilot tool by that alone
(`packages/contract/src/agent-catalog.ts`); one only people may call is excluded, with its
`reason`. Scopes are `read`, `write` and `admin`, each including the one before. To exercise
admin work with a key, create one at `/<slug>/settings/ai` as an owner or admin and pick `admin`
(new keys start at `write`), or, with the cookie, `apiKeys/create` with
`{"json":{"name":"Local agent","scope":"admin","workspace":"<slug>"}}`: the answer's `json.token`
(`de_…`) is shown only there.

## Environment

`.env` at the repo root; every app loads it via `dotenv -e ../../.env`. See `.env.example`.

| Key                                                       | Needed for                                                                        |
| --------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `POSTGRES_URL`                                            | **Required.** Our database: workspaces, metadata, views and activity.             |
| `POSTGRES_URL_NON_POOLING`                                | Optional: a direct connection drizzle-kit uses instead (behind a pooler).         |
| `BETTER_AUTH_SECRET`                                      | **Required.** Sessions; root for derived keys (agent tokens, run engine).         |
| `BETTER_AUTH_URL`                                         | **Required** off `localhost:$PORT` and Vercel: the auth origin (see below).       |
| `DATA_ENCRYPTION_KEY`                                     | Encrypts stored credentials. Set it in production (see below).                    |
| `AI_GATEWAY_API_KEY` / `AI_DEFAULT_MODEL`                 | Default model access for workspaces that don't bring their own key.               |
| `EXA_API_KEY` · `PARALLEL_API_KEY` · `FIRECRAWL_API_KEY`  | Deployment-wide fallbacks for the web-search plugin's per-workspace secrets.      |
| `DATA_SOURCE_ALLOW_PRIVATE_HOSTS`                         | `true` lets data sources (only) use private/loopback hosts. Development only.     |
| `AGENT_PLATFORM_FAKE`                                     | `true` runs AI on an in-memory agent that echoes. `next dev` only.                |
| `SAMPLE_DATABASE_URL` / `SAMPLE_DATABASE_CA`              | The sample database: a Postgres of its own, a schema and role per workspace.      |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`               | Shows and wires the GitHub sign-in button.                                        |
| `RESEND_API_KEY` / `EMAIL_FROM`                           | Password-reset (**required in production**) and invitation email; dev logs links. |
| `EVE_NEXT_PRODUCTION_PORT` / `EVE_NEXT_PRODUCTION_ORIGIN` | Self-hosted copilot: where `next build` points the `/eve/v1/*` proxy (see below). |
| `APP_ORIGIN`                                              | Self-hosted copilot: the app's origin for eve, when `BETTER_AUTH_URL` is unset.   |
| `AUTH_TRUSTED_PROXIES` / `AUTH_CLIENT_IP_HEADER`          | Self-hosted behind a proxy: which client IP the sign-in rate limits key on.       |
| `VERCEL_AUTOMATION_BYPASS_SECRET`                         | Set by Vercel's automation bypass: the server's calls to itself pass protection.  |

Missing keys disable a feature rather than crashing boot — `packages/service/src/env.ts` parses the
package's environment once, with a default or `optional()` for every key. A malformed one fails
the build and boot, naming the key: `BETTER_AUTH_URL` must be an http(s) URL (only its origin is
kept, so a trailing slash or path is dropped; blank reads as unset),
`DATA_SOURCE_ALLOW_PRIVATE_HOSTS` `true` or `false`, `AUTH_TRUSTED_PROXIES` addresses or CIDR
ranges. Anything added there must also go in `turbo.json`'s `globalEnv`: turbo hashes `.env`
itself (`globalDependencies`), but a key set in the real environment (CI, a host's settings)
reaches a task, and its cache hash, only through `globalEnv`.

- **No AI key** (neither the AI Gateway — `AI_GATEWAY_API_KEY`, or Vercel's OIDC token on Vercel —
  nor a workspace BYO key): AI attributes, web search planning and the copilot report "AI is not
  configured" instead of failing silently.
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
- **Self-hosting the copilot.** Vercel builds and runs eve as a service of the project by itself.
  Elsewhere eve is a second process: `next start` proxies `/eve/v1/*` to it but doesn't start it.
  eve's docs say it does; if eve changes to match, `start:eve` double-starts, so check on every eve
  upgrade. Run `pnpm -F @repo/web build:eve` (`eve build`: it compiles the agent into
  `apps/web/.output`) as well as `pnpm build`, then `pnpm -F @repo/web start:eve` beside
  `pnpm -F @repo/web start`, with the same environment and under a supervisor: the README's
  [Running under a supervisor](README.md#running-under-a-supervisor) has the restart policy, the
  process group, the health probe, what a restart does to a running turn and a sample unit.
  `start:eve` serves that output on
  `127.0.0.1:4274`. `EVE_NEXT_PRODUCTION_PORT` changes the port: set it for `next build`, which
  writes the proxy's target into the build, and for `start:eve`. eve's `PORT` is its own, so its
  process reads the app's origin from `BETTER_AUTH_URL`, else `APP_ORIGIN`, which `start:eve`
  defaults to `http://localhost:$PORT` (the app's `PORT`). Workflow state lands in
  `apps/web/.eve/.workflow-data`: keep it on persistent storage. A turn cut off by a restart comes
  back only once its step's 860-second lease has ended: until then it looks stuck for good. A test
  of one sets `WORKFLOW_INLINE_OWNERSHIP_LEASE_SECONDS=20` for `start:eve` rather than wait that
  long. Next sets `NODE_ENV=production`
  itself and eve doesn't, though copilot tools run production's checks in eve's process, so
  `start:eve` sets it. When your host runs eve itself, give that process `NODE_ENV=production` and
  `BETTER_AUTH_URL` or `APP_ORIGIN`, and set `EVE_NEXT_PRODUCTION_ORIGIN` for
  `next build` to an origin that forwards `/_eve_internal/eve/eve/v1/*` to eve's `/eve/v1/*`.
  Either way the browser and the server reach eve on the app's own origin: `GET /eve/v1/health`
  there answers 200 when eve is up, and **Settings → Plugins** shows Copilot **Unavailable** when
  it doesn't (**Needs configuration** while the workspace has no model, which comes first).
- **`build:eve` without Docker.** `eve build` prepares a sandbox template for every agent, whether
  it opens one or not, on the first provider the machine offers: Docker when a daemon answers, else
  microsandbox on Apple Silicon or Linux with KVM, else just-bash. microsandbox's package isn't
  installed here, so that case stops at `failed to initialize sandbox template "root"`. Add
  `--skip-sandbox-prewarm` to skip the template. eve's docs say not to deploy such output, as it
  can't start a sandbox; this agent never starts one, so for it that output is safe to deploy. eve
  opens a sandbox only on demand: for a default tool (`defaultTools: false`), a tool calling
  `ctx.getSandbox()` (none does), or a file in a message or a tool's result (the panel sends text,
  the tools return JSON). A file part posted straight to eve with a person's token is the one way
  left, and it only fails that conversation (`Sandbox template "__root__" is not provisioned`). A
  change that adds any of these (a default tool, `agent/sandbox.ts`, attachments) needs the
  template: `build:eve` without the flag, and a provider wherever eve runs.
- **Auth rate limits** are per client IP, counted in Postgres: sign-in 10/min, sign-up 5/min,
  password-reset requests 3 per 5 min, every other `/api/auth` path 100/min (a few account paths
  are stricter; session reads aren't counted). Per person, on the same counters
  (`packages/service/src/rate-limit.ts`): invitations 20/min, new workspaces 10/h, new API keys
  20/h, and database connection tests, connects and reconnects 30/min together. OAuth client
  registration is limited to 10/h and token requests to 60/min per address; each API key or
  connected app makes at most 300 requests a minute to `/api/mcp` and `/api/v1`.

## Verify a change end-to-end

Static gate:

```sh
pnpm verify           # typecheck · lint · format · test
```

- **CI runs the same gate.** `.github/workflows/ci.yml` installs with `--frozen-lockfile` (it
  fails when a pnpm patch no longer applies), then runs typecheck, lint, format, a schema push
  and a second one that must change nothing (`pnpm -F db push:check`), test, build, and the
  copilot's build (`pnpm -F @repo/web build:eve`, which also prepares its sandbox template) on
  every PR and every push to main; `pnpm verify` locally is typecheck, lint, format and test. Its
  `runtime` job builds both, starts `next start` and `start:eve`, fails unless `/eve/v1/health`
  answers on the app's origin, and runs the runtime suite below. Its `runtime-dev` job starts
  `next dev` on eve's mock model, with the same health check, and runs the MCP e2e and the
  data-sources check, whose connect and import steps `next start` never reaches (both below).
- **Typecheck covers the routes.** `apps/web`'s `typecheck` runs `next typegen` before `tsc`: it
  writes `next-env.d.ts` and `.next/types` (both ignored by git; no build or database needed), so
  a page, layout or route handler takes Next's generated
  `PageProps<"/[workspace]/objects/[slug]">`, `LayoutProps<…>` or `RouteContext<…>`, and props
  that don't fit the route fail typecheck, not only `next build`.
  A bare `tsc` in `apps/web` with no `.next/types` caches `PageProps` errors in
  `apps/web/.cache/tsbuildinfo.json`, and they outlive `next typegen`. Use `pnpm typecheck`; if it
  happens, delete that file.
- **Tests are `node:test` + tsx** in `packages/service`, `packages/contract`,
  `packages/plugin-sdk`, `packages/bundled-plugins`, `packages/datagrid`, `plugins/*` and
  `apps/web`. Database suites run when `TEST_POSTGRES_URL` points at a Postgres with the schema
  pushed (CI sets it) and skip otherwise; `TEST_DATASOURCE_URL` optionally points the
  external-source suites at a separate "customer" database. turbo passes both through to `test`.
  Never module-mock — test against a real Postgres.
  Never skip, disable or quarantine a test to get past a failure: find the cause. The only skips
  are for what the machine lacks (`TEST_POSTGRES_URL` unset, no `citext`).
- **Counting tests.** `pnpm test` is `turbo run test`, which stops at the first failing package.
  On macOS two service tests always fail by platform (`fetch-page` needs a `127.0.0.2` loopback,
  `pg-proxy` needs `tcp_user_timeout`) and can cancel other packages' tests, so count there with
  `pnpm exec turbo run test --continue`. CI runs both on Linux.
- **Lint is a clean gate.** `oxlint.config.ts` extends the ultracite presets (`core`, `react`,
  `anti-slop`, and `next` for `apps/web` and `packages/service`); every rule is an error. It adds
  two import fences: the plugin boundary on `plugins/**` (see "Rules that matter") and, on
  `packages/service/src/datasource/kinds/**`, the network and driver modules a kind reaches only
  through its engine. `no-await-in-loop` is the one rule turned off. Prefer fixing code over
  `oxlint-disable`; when a rule is genuinely wrong for a line, disable that line with a
  `-- reason`. A directive that no longer suppresses anything is an error too.

Runtime — drive the real UI. Playwright and Chromium are available in most agent sandboxes
(`require("playwright")`, `chromium.launch()`); `agent-browser` works too where installed.
`apps/web` on :3000 is the only runtime surface:

1. Sign up (curl above), keep the cookie.
2. `/workspaces` opens the workspace (`/<slug>`, its home, set up already);
   `/<slug>/objects/companies` is the records grid (edit a cell, filter, sort, add a field, save a
   view); a row opens `/<slug>/objects/companies/<id>`. An object's views are the tabs above its
   records (`?view=<id>` links one): New view adds a table or a board, each tab's menu renames,
   moves, changes type, shares or deletes, and `/<slug>/objects/deals` has the Pipeline board (drag
   a card to another stage). Customize on the home and record pages, and Customize sidebar, start
   edit mode (from `md` up): show, hide, move and configure sections, for Just me or Everyone.
3. `/<slug>/settings/data-sources` connects a Postgres (a local one needs
   `DATA_SOURCE_ALLOW_PRIVATE_HOSTS=true`): every table of its schemas becomes an object.
4. `/<slug>/settings/plugins` enables plugins and stores their secrets; `/<slug>/settings/ai` sets
   the model provider, creates API keys, shows the MCP endpoint and lists the apps connected over
   OAuth.
5. External agents: `POST /api/mcp` (MCP over Streamable HTTP) with a workspace API key or an
   OAuth access token, and `/api/v1` (OpenAPI) with a key.

**OAuth for MCP, without a browser.** The MCP resource, the issuer and the discovery documents are
built from the app's origin (`BETTER_AUTH_URL`, else `http://localhost:$PORT`): reach the dev
server there. An unauthenticated `POST /api/mcp` answers 401 with
`resource_metadata=…/.well-known/oauth-protected-resource/api/mcp`; from there a
client registers at `/api/auth/oauth2/register` and authorizes at `/api/auth/oauth2/authorize`
(PKCE, `resource=<origin>/api/mcp`). The browser steps can be driven with the person's cookie
and `accept: application/json` (each answers `{"redirect":true,"url":…}`). The workspace a grant
is for is a parameter of the authorization request, `workspace=<slug>`; a person with several
workspaces whose request names none lands on `/oauth/workspace?<signed query>`, whose choices
authorize again with the same parameters and `workspace=<slug>` (add it yourself to skip the
picker). Then `/oauth/consent?<signed query>`: `POST /api/auth/oauth2/consent` with
`{"accept":true,"scope":"read write","oauth_query":"<signed query>"}` (every level up to the one
allowed) (the signed query names
the workspace; no header). The answer is the app's callback with the code; exchange it at
`/api/auth/oauth2/token`. `packages/service/src/testing/oauth.ts` does exactly this in-process.
Access tokens start with `deo_` and work on `/api/mcp` only, as `Authorization: Bearer deo_…` —
or, when the exchange carried a `DPoP` proof header (RFC 9449, `token_type: DPoP`), as
`Authorization: DPoP deo_…` with a fresh proof of the same key on each request (`dpopKey()` in
that file signs one).

**Every agent tool, end to end.** `apps/web/scripts/mcp-e2e.ts` drives all 74 tools against a
running dev server the way agents reach it (`@modelcontextprotocol/client` over Streamable HTTP,
and Playwright for the browser steps): keys at each level — the owner's (`K_owner`), an admin's
(`K_admin`) and one that mints keys (`K_issuer`) with admin, the default (`K_default`, write) and
`K_read`; an app connecting over OAuth (registration, the workspace picker, the consent page
starting at write, PKCE, a Bearer token, then a token bound to the app's DPoP key, minting a
key, disconnecting); `/api/v1` refusals; and the copilot in the browser (its
approvals, a key typed to `ai_set_api_key` masked on the approval card, a session limit stopped
and approved, the copilot turned off).
Its clients speak both protocol eras: the default key and the app's first sign-in run the
2025 `initialize` handshake, the others negotiate the 2026-07-28 revision. It needs no model key —
it serves a stand-in for Anthropic's API at `ANTHROPIC_BASE_URL`, and the copilot runs on eve's
mock model — but the dev server must get both, so start it with `pnpm -F web dev` (turbo's
`pnpm dev:web` passes only the environment `turbo.json` declares):

```sh
ANTHROPIC_BASE_URL=http://127.0.0.1:4318/v1 EVE_MOCK_AUTHORED_MODELS=1 \
  DATA_SOURCE_ALLOW_PRIVATE_HOSTS=true pnpm -F web dev
MCP_E2E_ORIGIN=http://localhost:3000 ANTHROPIC_BASE_URL=http://127.0.0.1:4318/v1 \
  pnpm -F web mcp:e2e   # ✓ MCP e2e passed: all 74 tools called.
```

It signs up five people (`e2e-<run>-…@dataembed.local`) from an address of its own: every
request it makes, the browsers' included, carries a random `X-Forwarded-For` per run, which the
auth rate limits key on in development (no `AUTH_CLIENT_IP_HEADER` or `AUTH_TRUSTED_PROXIES`), so
runs back to back, or several against one dev server, never share the sign-up (5 a minute) or
OAuth registration (10 an hour) limits. It connects a scratch schema of the dev database
(`mcp_e2e`, dropped at the end) and ends by deleting the workspace it built; the people and the
owner's second workspace stay. It fails on any step that doesn't behave, and when a tool went
uncalled: a new procedure needs a step in `scripts/mcp-e2e/mcp-leg.ts`. A run takes a few
minutes, most of it the dev server compiling pages the first time.

**The UI, end to end.** `apps/web/scripts/runtime-checks.ts` drives the UI with Playwright against
a running server: 25 checks across plugins, the command menu, boards, views, fields, layouts, the
sidebar, data sources, open pages taking outside changes, saves outliving their page and mobile,
with no console errors or hydration warnings allowed anywhere. Start `next dev`, or `next build`
then `next start` with `start:eve` beside it, with `DATA_SOURCE_ALLOW_PRIVATE_HOSTS=true` and a
`SAMPLE_DATABASE_URL` (every check's workspace takes the sample), and give the suite the server's
`POSTGRES_URL` and `SAMPLE_DATABASE_URL`:

```sh
RUNTIME_ORIGIN=http://localhost:3000 pnpm -F @repo/web runtime:checks   # --only=4,10 for a subset
```

`RUNTIME_ARTIFACTS` names a folder for a failed check's screenshots and aria snapshots. It needs
Playwright's Chromium. Check 11 asks eve for its health on the app's origin, so `next start` needs
`build:eve`'s output (without Docker, see "`build:eve` without Docker" above). Production refuses
data-source TLS Off, so on `next start` the data-sources check stops at that refusal; its connect
and import steps, and the numbers check's connected table, run on `next dev`.
`next build` type-checks `apps/web/scripts/**`, so a type error in a script fails the app build.
When CI's `runtime` job fails it uploads a `runtime-artifacts` folder: these, plus `app.log` and
`eve.log`, the two servers' output.

**What a real model covers.** Nothing in CI runs a real model, and nothing above does either: the
e2e's copilot runs on eve's mock, `ai-fill.test.ts` stands a mock in for the model, and the runtime
suite sets AI values by hand. They hold the app's side: which tools a caller gets, what waits for
approval, what a card shows, what a write stores. They don't reach the model's side: which tool it
picks, what it writes as input (the mock can't write arrays, so `layouts_update` never reaches its
Before → After card), the same tool twice in one thread (the mock repeats a call's id, so the
second never runs), an AI field's answers and their evidence. So two things only a person can run,
with a key in a workspace (Settings → AI & agents), after a change that reaches them:

1. **A copilot smoke.** `pnpm agent:smoke` (below) runs a read and an approved write; approve a
   layout change by hand and check what was stored.
2. **A fill smoke.** Run an AI field over a few records and read its answers and evidence.

Each is one model on one workspace: a look, not a gate, and it replaces none of the checks above.
An agent session doesn't run either: they spend a real key.

Don't stop at typecheck — open the flow and look at it.

### The agent (Claude Managed Agents)

Every AI job (a copilot thread, an AI fill, a Find records import) is a session of one agent on
Claude Managed Agents, defined in `agents/dataembed/` and reached only through
`packages/service/src/agent/platform.ts`. Tests use the fake platform
(`src/testing/fake-agent-platform.ts`); nothing in CI calls Anthropic. To run it for real, the
agent's owner:

1. **Applies the agent.** `pnpm agents:plan` shows what `ant apply` would change, `pnpm
   agents:apply` applies it. Never add `--force` or `--prune`: they replace or delete what the
   platform holds. Its ids go in `ANTHROPIC_AGENT_ID` and `ANTHROPIC_ENVIRONMENT_ID`, beside
   `ANTHROPIC_API_KEY`.
2. **Gives MCP a public address.** Sessions call `<AGENT_MCP_ORIGIN>/api/mcp` from Anthropic's
   side, so in development `AGENT_MCP_ORIGIN` is a tunnel to the dev server (`cloudflared tunnel
   --url http://localhost:3000`, say). The browser stays on localhost.
3. **Registers the webhook.** Agent session events go to `<origin>/api/agent/webhook`, its signing
   key in `ANTHROPIC_WEBHOOK_SIGNING_KEY`. Without it the webhook is refused and jobs move on as
   they're read (`jobs_get`, `jobs_list`) and by the cron.
4. **Runs the cron.** `GET /api/cron/agent` with `Authorization: Bearer $CRON_SECRET`, every 15
   minutes on Vercel (`apps/web/vercel.json`): it syncs sessions at work, expires approvals,
   retires stranded starts and deletes finished jobs' sessions. Locally, `curl` it.

Then `pnpm agent:smoke` (`apps/web/scripts/agent-smoke.ts`, against `AGENT_SMOKE_ORIGIN`, default
`http://localhost:3000`) runs one thread end to end: a read over MCP, a rename that waits as an
approval, the owner's approve, the rename stored. It spends real tokens, so the owner runs it by
hand after a change to the agent, its tools or its sessions; CI and agent sessions never do.

### Social cards

`src/lib/page-metadata.ts` builds the marketing and docs pages' title, canonical, Open Graph and
Twitter tags (a page's `openGraph` replaces the root's whole object, site card included, so the
builder restates it). The prose pages (about, contact, privacy, terms) get their own card from
`app/og/pages/[...slug]/route.tsx`. Docs pages get theirs from `app/og/docs/[...slug]/route.tsx`,
plus TechArticle + BreadcrumbList JSON-LD. Each doc's `lastModified` is hand-set in its frontmatter
(`lastModified: 2026-10-27`) and feeds the sitemap's lastmod, `og:modifiedTime` and the
TechArticle's `dateModified`; the schema in `source.config.ts` requires it, so a page without
one fails the build. Bump it when you change the page. The `(auth)` pages (sign-in, invitations,
an MCP client's workspace picker and consent) and the signed-in app (`(app)`) are `noindex`.

## Platform matrix

| Surface                               | Dev command                | Agent-verifiable at runtime?                        |
| ------------------------------------- | -------------------------- | --------------------------------------------------- |
| Web (Next.js, :3000)                  | `pnpm dev:web`             | **Yes** — Playwright / agent-browser                |
| MCP + OpenAPI (`/api/mcp`, `/api/v1`) | runs inside `pnpm dev:web` | **Yes** — any MCP client, or `curl` with an API key |
| eve copilot (`apps/web/agent`)        | runs inside `pnpm dev:web` | With a model key, or eve's mock model (the MCP e2e) |

## Rules that matter

- **Contract first.** `@repo/contract` declares every procedure (zod inputs, zod outputs; records
  and plugins still type-only). `@repo/service` implements it; clients import only `@repo/contract`.
- **One record service.** Routers, plugins, the copilot's tools and the MCP server all read and
  write records through `packages/service/src/crm/records.ts`, so scopes, validation and the
  activity log apply to everyone. Never query a data source directly.
- **Tenancy.** Every app table is keyed by `organization_id` with composite
  `(organization_id, id)` foreign keys between workspace tables. A call acts in the workspace
  `requireWorkspace` resolves from the slug its input names (`workspace`, from `workspaceBase`):
  for someone signed in once they are checked to be a member, for a key, connected app or the
  copilot only when it is their own. Never take an organization id from input.
- **Plugins reach the app only through the SDK:** `PluginContext` on the server
  (`@repo/plugin-sdk/server`), the host API in the browser (`useHost`, `FieldValue`, `RecordLink`
  from `@repo/plugin-sdk/app`). Of our packages a plugin imports only `plugin-sdk`, `contract`,
  `ui` and `datagrid`: never `@repo/service`, `@repo/db`, `@repo/bundled-plugins`, another plugin,
  `@/…` or `next`. `oxlint.config.ts` fences those imports, and
  `packages/bundled-plugins/src/boundaries.test.ts` adds what lint can't see: a plugin's
  dependencies, its exports, and that it makes no raw `.call(`. The core
  field types are a plugin too (`core-fields`), on the same registry as every other type.
- **Customer databases.** No DDL against them, ever; read-only by default; every identifier comes
  from our metadata and every value is a bound parameter (`datasource/postgres/compile*.ts`).
- **Mutations go through oRPC or the better-auth client — never Next Server Actions.** What each
  write changes is declared on its procedure in the contract (`invalidates` in its access meta: a
  namespace or a read procedure; a write without it doesn't compile), applied by the query
  client's MutationCache (`query-client.ts`) with the default error toast, and by the copilot when
  a tool call finishes. A mutation stays pending until those reads land; its own options add only
  what is its own, never `invalidateQueries`. Nothing refreshes everything.
- **Auth gating is per-page, on purpose.** Every page of a workspace calls
  `requireMember(workspace, path)` itself (behind `<Suspense>`: signed out it sends the viewer to
  sign in, and a workspace they aren't a member of is not found); the other protected pages call
  `requireUser("/literal-path")`.
  `apps/web/src/proxy.ts` only adds an optimistic 307 to login when no session cookie is present,
  for the paths in `src/auth/protected-routes.ts` (`/workspaces` and any `/<slug>/…`) and its
  literal matcher. Links within a workspace start with its slug (`useWorkspaceSlug()` and the
  builders in `@repo/contract/workspace/workspace-paths`), and so does every call in it
  (`workspace: useWorkspaceSlug()`, `host.slug` in a plugin). A page prefetches with the very
  input its components read with, so the browser doesn't read it again.
- **Cache Components and Partial Prefetching are on** (`apps/web/next.config.ts`). Request data
  (`headers()`, the session, `params`, `searchParams`, `usePathname`) sits inside `<Suspense>`;
  route segment `dynamic`/`revalidate` exports are not allowed.
- **No `any`, no non-null `!`, no `as` casts** (a justified `// SAFETY:` comment is the
  exception). Kebab-case filenames. Model state so illegal states can't be represented.
- **No code debt.** No shims, compatibility layers, upgrade steps, backfills, dead code or
  "temporary" layers: delete whatever a change replaces.
- **`pnpm db:push` is destructive on a dirty database.** `pnpm db:push-remote` targets production;
  never run it from an agent session.
- **Dates.** Record and grid values use `formatDateForDisplay` from
  `@repo/datagrid/lib/data-grid-values` (the viewer's locale and time zone, 4-digit year). Text
  that mustn't depend on the viewer (an API key's expiry, what the server renders until the
  viewer's date replaces it) uses `formatPinnedDate` or `formatPinnedDateTime` from the same
  module (en-US, UTC).
- **Numbers.** Record and grid values use `formatNumberCellValue` from the same module: the digits
  stored, however many (a double's are `String(n)`'s; a format's decimals are a floor, never a
  cap), in the viewer's locale, or `en-US` until hydrated on a page the server renders.

## Adding a plugin

Plugins are first-party and compiled in; a workspace only turns the `default` tier on or off
(`core` is always on).

1. **The package.** `plugins/<id>`, named `@repo/plugin-<id>` (`plugins/kanban`'s `package.json`
   and `tsconfig.json` are a start). Its `./manifest` exports `manifest` (`definePluginManifest`).
   Add `./server` (`definePluginServer`) and `./app` (`definePluginApp`), each a default export,
   only when it has server code or UI. Dependencies stay on the list in `boundaries.test.ts`, at
   `catalog:` or `workspace:` versions.
2. **The composition root.** In `packages/bundled-plugins`: a dependency in `package.json`, the
   manifest in `BUNDLED_MANIFESTS` (`src/manifests.ts`; display order, core first), and the id in
   `BUNDLED_SERVERS` (`src/server.ts`) and `BUNDLED_APPS` (`src/app.ts`), `null` for an entry it
   doesn't have. A missing id fails typecheck.
3. **`pnpm install`, then `pnpm verify`.** `boundaries.test.ts` holds the package to the plugin
   boundary; `bundled.test.ts` pins every contribution's full id, so a new one is added there.

## Map

```
apps/web/src/app/
  (marketing)/      landing, about, contact, privacy, terms
  (auth)/auth/      login · register · password-reset · password-update
  (auth)/invite/[id] accept an invitation
  (auth)/oauth/     an MCP client's sign-in: workspace picker · consent
  .well-known/      OAuth discovery (protected resource, authorization server)
  (auth)/workspaces the app's entry (opens the workspace used last) · new (make one)
  (app)/[workspace]/ a workspace, by slug: home · objects/[slug] (its views) ·
                    objects/[slug]/[recordId] · settings/*
  (docs)/docs/      fumadocs, content in apps/web/content/docs
  api/              auth · orpc · v1 (OpenAPI) · mcp · runs/[runId]/continue · search (docs) ·
                    markdown (pages as Markdown) · [...path] (JSON 404 for any other path)
  og/               social cards: docs and prose pages (opengraph-image is the site's)
apps/web/src/plugins/ the app's plugin host: registry, host provider, the in-app table binding
apps/web/src/components/layout/ slots and edit mode
apps/web/agent/     the eve copilot: instructions, tools, channel auth (its UI: plugins/copilot)
packages/contract/  the oRPC contract + shared CRM schemas (values, filters, views, attributes),
                    page layouts (layout/) and the slot catalog (plugin/slots.ts)
packages/service/   routers, auth, OAuth, data sources, record service, plugin runtime, run engine,
                    AI model factory, API keys, agent tools, MCP server
packages/plugin-sdk/ plugin authoring API (manifest · server · app · errors · contributions/*)
packages/bundled-plugins/ the composition root: every plugin's manifest, server and app entry,
                    and the two manifest-only plugins (core-views, managed-source)
packages/db/        Drizzle schema + client
packages/ui/        shadcn base-vega components + AI components (components/ai)
packages/datagrid/  tablecn data grid (TanStack Table v9)
plugins/            core-fields · core-record · core-home · core-nav · postgres-source ·
                    crm-starter · kanban · copilot · ai-enrich · web-search · copilot-instructions
```

`CLAUDE.md` carries the Claude-specific conventions and the short command list.
