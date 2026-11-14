# Agent Instructions

## Agent-driven development

Read [AGENTS.md](./AGENTS.md) first — it is the runnable guide: quickstart, the seeded login, how
to sign in without a browser, and how to verify a change against the real UI. Read
[ARCHITECTURE.md](./ARCHITECTURE.md) before changing data sources, the record service, plugins or
agents. `.env.example` lists every env key. [GLOSSARY.md](./GLOSSARY.md) holds the product's
words, and all prose follows it. This file adds the conventions and the decisions behind them.

Gate every change with `pnpm verify` (typecheck · lint · format · test). CI runs the same steps
plus a frozen-lockfile install, a schema push that a second push must leave unchanged
(`pnpm -F db push:check`) and `pnpm build`; a `runtime` job runs the runtime suite against
`next start` invite-only, and a `runtime-dev` job runs the MCP e2e against `next dev`, then the
data-sources, AI, waitlist and main-pages checks on it invite-only (`.github/workflows/ci.yml`, on
every PR and every push to main).

**`pnpm lint` is a clean gate.** `oxlint.config.ts` extends the ultracite presets (core, react,
anti-slop, and next for `apps/web` and `packages/service`); every rule is an error, and so is a
disable directive that suppresses nothing. Fix the code, don't add config overrides; a
`// oxlint-disable-next-line rule -- why` needs a stated reason.

**Commits** are `Area: what changed` (`Activity: undo refuses a deleted plugin's changes`): one
concise line, no ", as …" essays; a body only when the why isn't obvious.

## Project Overview

Turborepo monorepo with pnpm. An AI-native, customizable CRM: a Next.js app with oRPC, Drizzle on
Postgres, better-auth (workspace = organization), customer Postgres data sources, plugins, and a
copilot on eve (`apps/web/agent`), its models through the Vercel AI Gateway; it calls the app's
tools in process, and external agents call the same ones over MCP.

## Structure

- `apps/web/` - Next.js app (fumadocs for docs); `apps/web/agent` is the eve agent it serves at
  `/eve/v1`
- `packages/contract` - oRPC contract: zod inputs, DTO outputs, OpenAPI meta, the shared CRM
  schemas in `src/crm/` (values, fields, filters, views), page layouts in `src/layout/`, layers
  in `src/layer/` and the slot catalog and UI spec in `src/plugin/` (client-safe)
- `packages/service` - implements the contract: routers (`src/routers`), auth, OAuth for MCP
  clients (`src/oauth`), parsed `env.ts`, data sources (`src/datasource`: the Postgres reader,
  writer, DDL and SQL console), the sample database (`src/sample`), the record service and
  metadata (`src/crm`), the plugin runtime (`src/plugins`), the agent seam (`src/agent`),
  the waitlist, API keys, agent tools and the MCP server
- `packages/plugin-sdk` - the plugin API: `./manifest`, `./server`, `./app`, `./errors`,
  `./contributions/*`, plus shared helpers (`./read-state`, `./testing`)
- `packages/bundled-plugins` - the composition root: `BUNDLED_MANIFESTS` and the server and app
  maps (adding a plugin: ARCHITECTURE.md, Plugins)
- `plugins/*` - the first-party plugins: core-fields, core-record, core-home, core-nav,
  postgres-source, crm-starter, kanban, copilot, ai-enrich, web-search, copilot-instructions. One
  more is only a manifest in `packages/bundled-plugins/src/core`: core-views (its table and chart
  bindings are in-app, `apps/web/src/plugins/core-views.tsx`). That makes 12. Of our packages,
  plugins import only plugin-sdk, contract, ui, datagrid (lint-enforced)
- `packages/db` - Drizzle schema + client, local Supabase config (`supabase/config.toml`)
- `packages/ui` - shadcn `base-vega` registry (Base UI primitives, sonner, the chat parts: message,
  bubble, trace, item, input-group, message-scroller) + `components/ai` (the agent loader), the
  form kit (`src/lib/form`, `components/form/*`) and recharts (`series-chart.tsx`)
  - `src/components/*` — primitives, `src/styles/globals.css` — tokens (`shadcn add` puts any
    hooks or utils a component brings in `src/hooks`, `src/lib`)
  - Add components: `cd packages/ui && pnpm dlx shadcn@latest add <name>`; never let it overwrite
    a file we changed (`button.tsx` adds `loading`, `input-group.tsx` focuses a textarea too)
- `packages/datagrid` - vendored tablecn data grid (TanStack Table v9)

### Contract-first API

`@repo/contract` is the single source of truth: each feature has a `<feature>-schema.ts` (zod
inputs, zod DTOs with their `z.infer` types) and a `<feature>-contract.ts` (procedures declaring
who may call them in their `access` meta), registered in `src/index.ts`. A workspace procedure
starts from `workspaceBase` (`src/base.ts`), whose input is the workspace's slug (`workspace`),
then adds its own slug-free `.input()`; oRPC merges the two. The few that act outside any
workspace (a person's workspaces, an invitation) start from `sessionBase`; those anyone may call,
signed in or not (joining the waitlist), from `publicBase` with `callers: "anyone"`, served with
`allowAnyone` and limited per client address. A procedure agents may call (`callers: "agents"`)
is an MCP and copilot tool by that alone, built from the contract (`src/agent-catalog.ts`); one
only people may call is an excluded operation, with its `reason`; a public one is neither.

Every output is a zod schema (`.output(z.object({ view: viewSchema }))`), record values included
(`src/index.test.ts`); never oRPC's unchecked `type()`. oRPC validates what a handler returns and
strips undeclared keys, so an output is a runtime allow-list and a slip (null for an optional, a
value outside an enum) is a 500 "Output validation failed". Handlers still return explicit
projections (`packages/service/src/crm/dto.ts`) so secrets never leak. An output never reuses an
input's limits for a shape stored unchecked (a field's synced enum options). A new procedure
starts from `workspaceBase` (or `sessionBase` / `publicBase`), declares its callers (agents with a
scope, people only with a `reason`, or anyone), `irreversible` when it can't be undone, a write
its `invalidates`, and a zod output.

`@repo/service` implements the contract with `os = implement(contract)`; workspace procedures go
through `os.<ns>.use(requireWorkspace)`, which resolves the workspace the input names for a
session (once the person is checked to be a member), API key, connected app (OAuth) or agent
session (eve's caller, in process: only its own workspace, checked against its live
`agent_session` row) into
`context.workspace` and enforces the declared access before input validation. Agent tools hide
`workspace` and fill in the credential's. An `irreversible` call by anything but a session is
held there (`agent/approval-requests.ts`): a sealed `pending_approval` row and a
`PENDING_APPROVAL` error; `approvals.approve` (any admin) replays it as the asker through
`feature-routers.ts`, and only the asker (the key, the grant, or the very agent session) reads
what it answered. With `always` it also writes an `approval_allowance` (that asker, that
procedure): the asker's later calls to it run at once, as its own call, recorded as approved rows
(`by_allowance`).

Every page of a workspace sits below its slug (`apps/web/src/app/(app)/[workspace]`): links are
built with the slug (`@repo/contract/workspace/workspace-paths`), and every call passes it
(`workspace` from the page's params, `useWorkspaceSlug()` in a component, `host.slug` in a
plugin), a page's prefetch with the same input its components read. Mount routers in
`feature-routers.ts` (`root-router.ts` adds only approvals, which replays the others);
`os.router` fails to compile if a procedure is missing or mistyped. Feature routers stay plain
objects. An agent tool that shapes its result for a model has a presenter in its namespace's own
file (`packages/service/src/agent-tools/presenters/<namespace>.ts`); one without passes its
result through. Clients type against `ContractClient` and the schema files' DTOs; only server code
(route handlers, RSC, the MCP route) imports `@repo/service`. No procedure is named `apply`,
`bind`, `call`, `then`, `toJSON`, `toString` or `valueOf` (the oRPC client's proxy owns them).
Customer SQL runs only through `sql.query` (`sql-console.ts`, counted per person:
`RATE_LIMITS.sqlQuery`), DDL only through `schema.change`.

### Mutation path

Mutations go through oRPC or the better-auth client — never Next Server Actions. What a write
changes is declared in the contract, on its procedure's access meta: `invalidates` names the reads
it may change, as a namespace that has reads (`"records"`) or a read procedure (`"objects.get"`;
`access.test.ts` holds it to one), and `leavesWorkspace` marks a write that takes the person out
of the workspace. A write without `invalidates` doesn't compile. The query client's MutationCache
(`query-client.ts`) applies them once, for every mutation, by the mutation key oRPC sets, when it
settles, failed or not (a refusal means the caller's reads are out of date), and returns the
refetches' promise: the mutation's own `onSuccess` runs first, and the mutation stays pending
until its reads land (a confirm dialog awaiting it stays up meanwhile; a delete that leaves the
page closes it in its `onSuccess`, through the handle `alertDialog.open` returns). The host's
`applyAgentCalls` (`orpc/agent-calls.ts`, by procedure path) applies the same declarations to an
agent's writes: the copilot calls it when a dataembed tool call finishes
(`plugins/copilot/src/copilot-writes.ts`). A failure is an error toast unless the mutation shows
it itself (`meta: { errorToast: false }`). A dry run says it writes nothing
(`meta: { writesNothing: true }`) and reads nothing again. So a mutation's own options declare
only what is its own (navigation, its toast, optimistic values through `optimisticWrites` with
their read in `meta.updated`, dropping a deleted entity's reads its page still shows) and never
call `invalidateQueries`; only a refresh that no write causes is made where it happens. Keys are
always the partial-match `.key()` (a family, or one data source's reads:
`.key({ input: { dataSource } })`), never `queryKey({ input })` and never everything. Every write
is a mutation (`orpc.<ns>.<proc>.mutationOptions()`): a raw `.call()` would bypass the cache.

A workspace plugin's spec or frame names procedures as data: the app calls them only through
`procedureUtilsAt` (`@/orpc/client`, the same keys as `orpc`), always with the host's workspace,
and only those the access meta admits (`bindingProblem`, `actionProblem`, `frameCallAllowed`).
The spec catalog (`uiNodeSchema` in `@repo/contract/plugin/ui-spec`) only grows: never rename,
remove or tighten a node or prop, since stored specs carry no version and must keep parsing. A
workspace plugin (`ws-` id) is a layer of target `plugin` whose one path is its manifest
(`plugins/workspace-plugins.ts`), Just me until an admin saves it for everyone; it only adds
sections, and its panels, spec and frame alike, never call admin, open-world or plugin-changing
procedures (`panelCallVerdict`), `activity.undo` included. A frame writes or moves the viewer only
while they use it (`navigator.userActivation` with the iframe focused; focus alone a frame can
fake). A big schema an agent needs (the spec catalog) is in no tool's input: `plugins_create` and
`plugins_update` take the manifest as plain JSON (`checkWorkspacePluginManifest` checks it), and
`plugins_manifest_schema` (`plugins.manifestSchema`) serves its JSON Schema on demand.
`agent-surface.test.ts` holds the tool list to its token budgets and the catalog out of it.

A form is `useAppForm` (`@repo/ui/lib/form`, plugins too): `form.AppField` with the kit's fields,
validators from the contract (an input schema, or its rule such as `workspaceNameProblem`; in the
app `contractRule` words an input's field for a form, never a re-stated rule), and an `onSubmit`
that calls `mutation.mutate` (`handleSubmit` rethrows). A form drawn from a JSON Schema
(`components/forms/json-schema-form.tsx`: plugin settings, action inputs, section and new view
options) holds each value as its control does (`FormValues`) and checks it with zod
(`z.fromJSONSchema`, or the view type's own schema). Other JSON-valued drafts (a field's config, a
plugin's own options form) stay in `useState` beside the form: form paths can't be typed over
`JsonValue`.

### Tables and drift

An object is its table: hiding one (`isHidden`, write scope, as for a field) only declutters the
sidebar, home and command menu (`isListed`); it stays readable, writable and in `describe`. A source
re-reads its tables in the background (`syncInBackground`, one claim on `sync_claimed_at`) when
listed over 5 minutes stale or when a query hits a vanished table or column; a vanished table's
object is flagged `missing`, never deleted, and a field is deleted only once its column is gone.
`crm/drift.ts` refuses a missing table's records up front, and a vanished table or column is
PRECONDITION_FAILED with the `table-changed` reason (`refusalReasonOf`), on which the web client
reads `objects` again, now and once the sync had time (`query-client.ts`). An object's key changes
only through `designateKey`. Only `table-sync.ts` opens sources without that hook
(`source-handles.ts`); everything else uses `openSource`.

Record, view, layout, field and object writes return the `activityIds` they logged (`activity`
table): config writes (views, layers, field and object settings) log in their own transaction,
record writes best effort after commit. Undo is `activity.undo`: it writes each entry's `before`
back, guarded by its `after` (changed since → CONFLICT); an entry's undo state comes only from
`verdictOf`. It covers record, layer, view, field and object updates and a view's delete; record
creates and deletes are final, and so are an import's inserts: `records.import` writes a batch
(≤500 rows, matched by the key or one field; a row matching several records fails) all or none,
logs each record it updated as a `record_updated` (the `activityIds` it returns, undoable) and one
`records_imported` entry of counts. A workspace plugin's delete is final: undo refuses a change to
it made before (`pluginDeletedSince`, checked again inside the undo's transaction). A page offers
undo with `useUndo()`'s toast (`components/activity/use-undo.ts`), never a hand-rolled inverse
write. A link to a record (`RecordLink`, the grid's open column) is a plain link to its page, and
a soft navigation there from within the workspace opens the peek instead: an intercepting route
(`[workspace]/@peek/(.)objects/[slug]/[recordId]`) that shows the same `RecordView` in a sheet
over the page (`record-peek.tsx`). Back closes it and the history is its trail; another page
closes it (`@peek/page.tsx` and `@peek/[...rest]` match every page but a peek); a refresh, a
shared link or Open page (a document load) opens the full page; ⌘, Ctrl, Shift, Alt or middle
click does what a link does.

Counts and totals are the source's: `records.aggregate` groups and measures in one read-only
statement (`datasource/compile-aggregate.ts`), and every chart or stat reads it (the chart view,
spec `chart`/`aggregateStat` nodes), never paging records to count. recharts lives only in
`packages/ui` (`series-chart.tsx`); the app loads it with `next/dynamic`
(`components/charts/series-chart.tsx`), since view types bind with the page.

### Copilot threads

A thread is an agent session (`packages/service/src/agent/sessions.ts`): the `agent` namespace
starts, steers and deletes it, for people only. The browser reads what it says only from the relay
(`agent.threadEvents`, an oRPC stream of the contract's `ThreadEvent`, history then live, resumed
by `lastEventId`; served at its own route for its longer `maxDuration`, which the stream ends
before), never from the platform; the panel folds them in one view machine
(`plugins/copilot/src/thread-state.ts`). Every session starts through `agent/launch.ts`;
its eve sessions are short (a thread idle a week goes on in a new one, its history ours:
`thread_event`), and a delete tombstones the row first and purges after the response.

The app is eve's only client: every call goes through `agent/platform.ts` (tests:
`testing/fake-agent-platform.ts`; `next dev` with `AGENT_MOCK_MODEL=true`: eve's mock model),
signed with a token minted for that call (`agent/eve-token.ts`, better-auth's jwt plugin) that the
channel admits only for its own session (`agent/eve-admission.ts`). The agent reaches dataembed
only through its dataembed tools, built in process from the agent catalog
(`apps/web/agent/tools/dataembed.ts`), the same ones MCP serves: dataembed is the gate, so an
irreversible call waits as an approval (`agent/approval-requests.ts`) whoever asks. eve's own tools
are the sandbox (`apps/web/agent/sandbox.ts`), fetch, the model's own web search and `fan_out`. A
plugin action starts a job with `ctx.agent.startJob` and answers `{ kind: "job" }`; the host sets
its budget (`agent/budgets.ts`, checked by `hooks/budget.ts` against the model spend eve records),
and it acts as the person who ran the action with that call's scope. Its progress is the records
its session's activity entries name. The model is the workspace's (`ai.setModel`, read on every
call: `agent/models.ts`). eve's hooks move the row as turns start and settle
(`agent/session-state.ts`, the only writer of its status); cron routes answer through `serveCron`
(`cron.ts`: the bearer, one 401), and the agent cron retries what a response or a hook didn't
finish. A finished job's session is deleted; a removed member's and a leaver's are retired; a
deleted workspace's are deleted before it is, or the delete is refused (with AI off, those left are
logged and the delete goes on).

## Conventions

- **One record service.** Routers, plugins, agent tools and the MCP server read and write records
  only through `packages/service/src/crm/records.ts`, so scopes, validation and the activity log
  apply to everyone; a data source is queried otherwise only by `sql.query` and `schema.change`.
  Every identifier comes from our metadata and every value is a bound parameter
  (`datasource/compile*.ts`).
- **The plugin boundary.** A plugin reaches the app only through the SDK: `PluginContext` on the
  server (`@repo/plugin-sdk/server`), the host API in the browser (`useHost`, `FieldValue`,
  `RecordLink` from `@repo/plugin-sdk/app`). `oxlint.config.ts` fences its imports, and
  `packages/bundled-plugins/src/boundaries.test.ts` adds what lint can't see: its dependencies,
  its exports, and no raw `.call(` but a stream's.
- **Auth gating is per page.** Every page of a workspace calls `requireMember(workspace, path)`
  itself: signed out it sends the viewer to sign in, and a workspace they aren't a member of is
  not found. It sits behind `<Suspense>` or a `loading.tsx` in the page's own folder (a parent's
  doesn't cover moving between its children); the `@peek` slot's empty pages render nothing, so
  they have nothing to gate. The other protected pages call
  `requireUser({ next: "/literal-path" })` (an OAuth step: `{ oauthQuery }`).
  `apps/web/src/proxy.ts` only adds an optimistic 307 to login without a session cookie, for the
  paths in `src/auth/protected-routes.ts`.
- **Cache Components and Partial Prefetching are on** (`apps/web/next.config.ts`). Request data
  (`headers()`, the session, `params`, `searchParams`, `usePathname`) sits inside `<Suspense>`;
  route segment `dynamic`/`revalidate` exports are not allowed; what the server's environment
  decides renders through `AtRequestTime`, never into the static shell. `pnpm build` catches a
  slip that `verify` doesn't: build after changing a page or layout.
- **Failed reads.** `failureOf` (`@repo/contract/failure`) sorts any error; a read shows through
  `readStateOf` (`@repo/plugin-sdk/read-state`) and the host's `ReadFallback`, which offers Try
  again only when stale or transient. An RSC page's primary read is `fetchRead`.
- **Email reports, never promises.** Mail goes out only through `deliverEmail`, after the change
  it announces commits; it never throws, and a write that sends one returns what it answered.
- **Types.** No `any`, no non-null `!`, no `as` casts (a justified `// SAFETY:` comment is the
  exception). Kebab-case filenames. Model state so illegal states can't be represented.
- **No code debt.** No shims, compatibility layers, upgrade steps, backfills, dead code or
  "temporary" layers: delete whatever a change replaces.
- **Dates.** Record and grid values use `formatDateForDisplay` from
  `@repo/datagrid/lib/data-grid-values` (the viewer's locale and time zone, 4-digit year); text
  that mustn't depend on the viewer uses `formatPinnedDate`, `formatPinnedLongDate` or
  `formatPinnedDateTime` (en-US, UTC).
- **Numbers.** Record and grid values use `formatNumberCellValue` from the same module: the digits
  stored, however many, in the viewer's locale, or `en-US` until hydrated on a server-rendered page.
  A record total (`RecordTotal`: exact, estimate, at_least) shows only through `countLabel`.
- **Docs pages** carry a hand-set `lastModified` in their frontmatter (required by
  `apps/web/source.config.ts`; it feeds the sitemap and social cards): bump it when you change one.
- **The schema.** `pnpm db:push` is destructive on a dirty database; `pnpm db:push-remote` targets
  production and never runs from an agent session.

## Decisions

Each is a choice a change could quietly undo, then why it stands.

- **Postgres only.** Reads, writes, introspection, DDL, the SQL console and the sample speak one
  dialect; a second engine would double each.
- **Prose says field; code says attribute.** Prose follows GLOSSARY.md; code identifiers and MCP
  tool names keep `attribute` (`attributes_*`): renaming a tool breaks agents already using it.
- **Every table is browsable on connect.** Dataembed is a client for the database as it is; hiding
  a table only declutters, since access control belongs to the source's role.
- **Values live only in source columns.** Our database holds config and the activity log, never a
  copy of a row: the customer's Postgres is the one truth, with nothing to sync or drift.
- **Activity is best effort, after COMMIT.** Our database can't join the source's transaction, and
  a write the source committed must never report failure; config writes log in their own.
- **Undo writes `before` back, guarded by `after`**, and never undoes record creates or deletes,
  an import's inserts or schema changes: their inverse would destroy or invent data.
- **Activity covers data and the config members shape** (views, layouts, workspace plugins, field
  and object settings), not admin settings: a plugin's enablement and settings and a data source's
  name and schemas. Those are admin-only and set back in Settings, and enabling a plugin or adding a
  schema cascades (sections, field types, synced objects), so writing `before` back wouldn't undo
  it. An object's key isn't logged either: it's set once (`objects.setKey`, irreversible), so
  there's no `before` to write back.
- **Activity values are cleared after 90 days** (`ACTIVITY_VALUES_KEPT_DAYS`, the daily
  `activity-prune` cron, layer and view snapshots too): customer data belongs in its own database.
- **Layers: defaults < Everyone < Just-me**, for views, layouts and workspace plugins alike, so
  every customization reads and resets one way. A click writes Just-me; Save for everyone and view
  create, rename, reorder and delete are admin-only.
- **No revisions or compare-and-set on layers.** The last write to a path wins and undo goes
  through the activity log; Just-me clicks save best effort (a page exit doesn't wait for
  them: a lost width costs little) and are logged for their owner alone.
- **Scopes are read < write < admin**, the same for API keys, OAuth apps and agent sessions, each
  including the one before; a new key starts at write, enough for an agent's everyday work.
- **Undo first, approve what can't be undone.** Reversible writes run at once with Undo; an
  `irreversible` call from anything but a person's session waits for any admin: one gate for all.
  An admin may allow one requester one tool for good (a thread or job: until it ends; a key or
  app: until revoked), and its calls still pass that gate, logged as approvals it ran.
- **Parity by construction.** `callers: "agents"` makes a procedure an MCP and copilot tool, both
  built from the one agent catalog: no hand-written tool can drift from the contract.
- **AI only through eve, its models through the AI Gateway.** One agent runs every AI job, on any
  provider's model the gateway serves (a workspace's admins pick it): no provider's agent platform
  holds our sessions, tools or history.
- **The host sets every session's budget** (thread $5, fill ≤$50, import $10), a hook against the
  model spend eve records (search and the sandbox aren't counted), and only a person's action
  starts a job: the deployment pays, so nothing spends it unasked.
- **Workspace plugins are data**: a UI spec of our catalog or a sandboxed frame, with no server
  code, so a workspace never runs code on our servers; bundled plugins are compiled in.
- **The workspace slug is in the input**, never a header: one resolution path for sessions, keys,
  apps and agents, and every URL and call names its workspace.
- **Outputs are zod schemas**: oRPC strips undeclared keys, so a secret can't leak through a spread.
- **Invalidation is declared on the contract**: the MutationCache and the copilot apply the same
  `invalidates`, so no mutation hand-picks what to refetch.
- **Tenancy by composite foreign keys**: `(organization_id, id)` between workspace tables, and no
  organization id from input, so a row can't point across workspaces.
- **Hosted on Vercel only** (`apps/web` is the project root, crons in `vercel.json`): one
  deployment target to keep working.
- **Invite-only.** Unset `OPERATOR_EMAILS` fails closed on Vercel and open locally, and an
  operator acts only once verified, so a deployment never opens by accident.
- **Data-source access is `read_only` < `read_write` (default) < `schema_write`**: schema changes
  need their own grant, so raising it is `updateConnection`, irreversible (meta can't key on input).
- **Data sources need verified TLS in production** (`disable` is for development): credentials and
  rows cross the internet.
- **Customer SQL is read-only by the server's rules**: one statement in a `READ ONLY` transaction
  that always rolls back, on its own connection, with no check of ours first: what Postgres refuses
  (a second statement, a write) is its error, worded plainly. The source's role is the real limit,
  so any member with read scope may run it.
- **The sample is a schema and a role per workspace** on a server of its own, at `schema_write` (a
  safe place to try DDL), kept after a workspace connects its own, never rebuilt; local for now.
- **Small by choice**: a hand-rolled UI spec renderer (no `@json-render`), charts as a core-views
  view type (no new package), client-side export capped at 50,000 rows.

## Commands

```bash
pnpm bootstrap        # first run: .env, local Postgres, schema, seeded dev user (re-runnable)
pnpm dev              # start all
pnpm dev:web          # web only
pnpm build            # build all
pnpm verify           # typecheck · lint · format · test (the gate)
pnpm lint             # oxlint (ultracite presets, every rule an error)
pnpm typecheck        # tsc (apps/web generates Next's route types first: next typegen)
pnpm test             # node:test
pnpm format:fix       # oxfmt --write
pnpm agent:smoke      # one real agent thread (owner only: real tokens, never CI or an agent)

# DB (local: db:start writes POSTGRES_URL and SAMPLE_DATABASE_URL into .env.local)
pnpm db:start         # local Supabase as a native process (no Docker); db:stop keeps the data
pnpm db:reset         # rebuild it empty, push, seed
pnpm db:push          # push Drizzle schema
pnpm db:seed          # the dev user (dev@dataembed.local / password123) and its sample
pnpm db:studio        # drizzle studio
pnpm db:push-remote   # push schema to prod (reads .env.production.local) — never from an agent
```

## Env

Uses `.env.local` then `.env` at root (`dotenv -e ../../.env.local -e ../../.env`).
`.env.example` names every key and what it turns on. `packages/service/src/env.ts` parses that
package's keys once; every key is optional or defaulted, so a missing one disables a feature
instead of crashing boot. A key added there also goes in `turbo.json` `globalEnv` (only it lets a
key set in the real environment through to a task and into its cache hash) and in `.env.example`:
`env.test.ts` holds all three to the same keys.

Required: `POSTGRES_URL` (PostgreSQL 15+), `BETTER_AUTH_SECRET`; `BETTER_AUTH_URL` when serving
from any origin other than `localhost:$PORT` or Vercel (else sign-up fails with `INVALID_ORIGIN`).
Crons are declared in `apps/web/vercel.json` (the Vercel project's root directory is `apps/web`).

The sign-up gate is `auth/sign-up-gate.ts`, in better-auth's `user.create.before`, comparing by
`lower(email)`: operators, approved waitlist addresses and pending invitations get in; anyone else
gets `SIGN_UP_NOT_APPROVED` (GitHub's lands on `/auth/register?error=`). Operators act through
`waitlist.*` and on `/operator` only once verified (`auth/operators.ts`); a test that needs the
gate imports `testing/invite-only-env` first.
