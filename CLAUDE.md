# Agent Instructions

## Agent-driven development

Read [AGENTS.md](./AGENTS.md) first — it is the runnable guide: quickstart, env matrix, how to
sign in without a browser, and how to verify a change against the real UI. Read
[ARCHITECTURE.md](./ARCHITECTURE.md) before changing data sources, the record service, plugins or
agents. This file only adds the Claude-specific conventions below.

Gate every change with `pnpm verify` (typecheck · lint · format · test). CI runs the same steps
plus a frozen-lockfile install, a schema push that a second push must leave unchanged
(`pnpm -F db push:check`) and `pnpm build`; a `runtime` job runs the runtime suite against
`next start`, and a `runtime-dev` job runs the MCP e2e and the data-sources check against
`next dev` (`.github/workflows/ci.yml`, on every PR and every push to main).

**`pnpm lint` is a clean gate.** `oxlint.config.ts` extends the ultracite presets (core, react,
anti-slop, and next for `apps/web` and `packages/service`); every rule is an error, and so is a
disable directive that suppresses nothing. Fix the code, don't add config overrides; a
`// oxlint-disable-next-line rule -- why` needs a stated reason.

## Project Overview

Turborepo monorepo with pnpm. An AI-native, customizable CRM: a Next.js app with oRPC, Drizzle on
Postgres, better-auth (workspace = organization), customer Postgres data sources, plugins, and a
copilot on Claude Managed Agents; it and external agents reach the app only over MCP.

## Structure

- `apps/web/` - Next.js app (fumadocs for docs)
- `packages/contract` - oRPC contract: zod inputs, DTO outputs, OpenAPI meta, the shared CRM
  schemas in `src/crm/` (values, attributes, filters, views), page layouts in `src/layout/` and the
  slot catalog in `src/plugin/slots.ts` (client-safe)
- `packages/service` - implements the contract: routers (`src/routers`), auth, OAuth for MCP
  clients (`src/oauth`), parsed `env.ts`, data sources (`src/datasource`: the Postgres reader
  and writer), the sample database (`src/sample`), the record service and metadata (`src/crm`),
  the plugin runtime (`src/plugins`), the Managed Agents seam (`src/agent`), API keys, agent
  tools and the MCP server
- `packages/plugin-sdk` - the plugin API: `./manifest`, `./server`, `./app`, `./errors`,
  `./contributions/*`, plus shared helpers (`./util`, `./testing`)
- `packages/bundled-plugins` - the composition root: `BUNDLED_MANIFESTS` and the server and app
  maps
- `plugins/*` - the first-party plugins: core-fields, core-record, core-home, core-nav,
  postgres-source, crm-starter, kanban, copilot, ai-enrich, web-search, copilot-instructions. One
  more is only a manifest in `packages/bundled-plugins/src/core`: core-views (its table and chart
  bindings are in-app, `apps/web/src/plugins/core-views.tsx`). That makes 12. Of our
  packages, plugins import only plugin-sdk, contract, ui, datagrid (lint-enforced)
- `packages/db` - Drizzle schema + client
- `packages/ui` - shadcn `base-vega` registry (Base UI primitives, sonner) + `components/ai`
  - `src/components/*` — primitives, `src/styles/globals.css` — tokens (`shadcn add` puts any
    hooks or utils a component brings in `src/hooks`, `src/lib`)
  - Add components: `cd packages/ui && pnpm dlx shadcn@latest add <name>`
- `packages/datagrid` - vendored tablecn data grid (TanStack Table v9)

### Contract-first API

`@repo/contract` is the single source of truth: each feature has a `<feature>-schema.ts` (zod
inputs, zod DTOs with their `z.infer` types) and a `<feature>-contract.ts` (procedures declaring
who may call them in their `access` meta), registered in `src/index.ts`. A workspace procedure
starts from `workspaceBase` (`src/base.ts`), whose input is the workspace's slug (`workspace`), then
adds its own slug-free `.input()`; oRPC merges the two. The few that act outside any workspace (a
person's workspaces, an invitation) start from `sessionBase`; those anyone may call, signed in or
not (joining the waitlist), from `publicBase` with `callers: "anyone"`, served with `allowAnyone`
and limited per client address. A procedure agents may call (`callers: "agents"`) is an MCP and
copilot tool by that alone, built from the contract (`src/agent-catalog.ts`); one only people may
call is an excluded operation, with its `reason`; a public one is neither.
Outputs are zod schemas (`.output(z.object({ view: viewSchema }))`), every one of them, record
values included (`src/index.test.ts`); never `type<T>()`, which checks nothing. oRPC validates what
a handler returns and strips undeclared keys, so an output is a runtime allow-list and a slip (null
for an optional, a value outside an enum) is a 500 "Output validation failed". Handlers still
return explicit projections (`packages/service/src/crm/dto.ts`) so secrets never leak. An output
never reuses an input's limits for a shape stored unchecked (an attribute's synced enum options). A
new procedure starts from `workspaceBase` (or `sessionBase` / `publicBase`), declares its callers
(agents with a scope, people only with a `reason`, or anyone), `irreversible` when it can't be
undone, a write its `invalidates`, and a zod output.
`@repo/service` implements the contract with `os = implement(contract)`; workspace procedures go
through `os.<ns>.use(requireWorkspace)`, which resolves the workspace the input names for a
session (once the person is checked to be a member), API key, connected app (OAuth) or agent
session token (`dea_`, only its own workspace, checked against its live `agent_session` row) into
`context.workspace` and enforces the declared access before input validation. Agent tools hide
`workspace` and fill in the credential's. An `irreversible` call by anything but a session is held
there (`agent/approval-requests.ts`): a sealed `pending_approval` row and a `PENDING_APPROVAL`
error; `approvals.approve` (any admin) replays it as the asker through `feature-routers.ts`, and only
the asker (the key, the grant, or the very agent session) reads what it answered. Every page of a workspace
sits below its slug (`apps/web/src/app/(app)/[workspace]`): links are built with the slug
(`@repo/contract/workspace/workspace-paths`), and every call passes it (`workspace` from the
page's params, `useWorkspaceSlug()` in a component, `host.slug` in a plugin), a page's prefetch
with the same input its components read. Pages gate themselves with `requireMember`. Mount routers
in `feature-routers.ts` (`root-router.ts` adds only approvals, which replays the others); `os.router`
fails to compile if a procedure is missing or mistyped. Feature
routers stay plain objects. An agent tool that shapes its result for a model has a presenter in its
namespace's own file (`packages/service/src/agent-tools/presenters/<namespace>.ts`); one without
passes its result through. Clients type against `ContractClient` and the schema files' DTOs; only
server code (route handlers, RSC, the MCP route) imports `@repo/service`. No procedure is named
`apply`, `bind`, `call`, `then`, `toJSON`, `toString` or `valueOf` (the oRPC client's proxy owns
them). Customer SQL runs only through `sql.query` (`sql-console.ts`, counted per person:
`RATE_LIMITS.sqlQuery`), DDL only through `schema.change`.

### Mutation path

Mutations go through oRPC or the better-auth client — never Next Server Actions. What a write
changes is declared in the contract, on its procedure's access meta: `invalidates` names the reads
it may change, as a namespace that has reads (`"records"`) or a read procedure (`"objects.get"`;
`access.test.ts` holds it to one), and `leavesWorkspace` marks a write that takes the person out of the workspace. A
write without `invalidates` doesn't compile. The query client's MutationCache (`query-client.ts`)
applies them once, for every mutation, by the mutation key oRPC sets, when it settles, failed or
not (a refusal means the caller's reads are out of date), and returns the refetches' promise: the
mutation's own `onSuccess` runs first, and the mutation stays pending until its reads land (a
confirm dialog awaiting it stays up meanwhile; a delete that leaves the page closes it in its
`onSuccess`). The host's `applyAgentCalls` (`orpc/agent-calls.ts`, by procedure path) applies the
same declarations to an agent's writes: the copilot calls it when a dataembed tool call finishes
(`plugins/copilot/src/copilot-writes.ts`). A failure is an error toast unless the mutation shows it itself
(`meta: { errorToast: false }`). A dry run says it writes nothing (`meta: { writesNothing: true }`)
and reads nothing again. So a mutation's own options declare only what is its own
(navigation, its toast, an optimistic row with `meta.updated`, dropping a deleted entity's reads
its page still shows) and never call `invalidateQueries`; only a refresh that no write causes is
made where it happens. Keys are always the partial-match `.key()` (a family, or one entity's
reads: `.key({ input: { dataSource } })`), never `queryKey({ input })` and never everything. Every
write is a mutation (`orpc.<ns>.<proc>.mutationOptions()`): a raw `.call()` would bypass the cache.
A workspace plugin's spec or frame names procedures as data: the app calls them only through
`procedureUtilsAt` (`@/orpc/client`, the same keys as `orpc`), always with the host's workspace,
and only those the access meta admits (`bindingProblem`, `actionProblem`, `frameCallAllowed`).
The spec catalog (`uiNodeSchema` in `@repo/contract/plugin/ui-spec`) only grows: never rename,
remove or tighten a node or prop, since stored specs carry no version and must keep parsing.
A workspace plugin (`ws-` id) is a layer of target `plugin` whose one path is its manifest
(`plugins/workspace-plugins.ts`), Just me until an admin saves it for everyone; it only adds
sections, and its panels, spec and frame alike, never call admin, open-world or plugin-changing
procedures (`frameCallProblem`), `activity.undo` included. A frame writes or moves the viewer
only while they use it (`navigator.userActivation` with the iframe focused; focus alone a frame
can fake).
A big schema an agent needs (the spec catalog) is in no tool's input: `plugins_create` and
`plugins_update` take the manifest as plain JSON (`parseWorkspacePluginManifest` parses it), and
`plugins_manifest_schema` (`plugins.manifestSchema`) serves its JSON Schema on demand.
`agent-surface.test.ts` holds the tool list to its token budgets and the catalog out of it.

A form is `useAppForm` (`@repo/ui/lib/form`, plugins too): `form.AppField` with the kit's fields,
validators from the contract (an input schema, or its rule such as `workspaceNameProblem`; in the
app `contractRule` words an input's field for a form, never a re-stated rule), and an `onSubmit`
that calls `mutation.mutate` (`handleSubmit` rethrows). A JSON-valued draft (view options, a
field's config) stays in `useState` beside it: form paths can't be typed over `JsonValue`.

### Tables and drift

An object is its table: hiding one (`isHidden`, owners and admins) only declutters the sidebar,
home and command menu (`isListed`); it stays readable, writable and in `describe`. A source
re-reads its tables in the background (`syncInBackground`, one claim on `introspected_at`) when
listed over 5 minutes stale or when a query hits a vanished table or column; a vanished table's
object is flagged `missing`, never deleted. Its records are refused up front, and a vanished table
or column is PRECONDITION_FAILED with `tableChangedData` (`tableChanged`), on which the web client
reads `objects` again, now and once the sync had time (`query-client.ts`). Only `table-sync.ts`
opens sources without that hook (`source-handles.ts`); everything else uses `openSource`. The
sample is local, stays after the workspace connects its own database, and nothing rebuilds it.

Record, view and layout writes return the `activityIds` they logged (`activity` table): config
writes (views, layers) log in their own transaction, record writes best effort after commit. Undo
is `activity.undo`: it writes each entry's `before` back, guarded by its `after` (changed since →
CONFLICT). It covers record, layer and view updates and a view's delete; record creates and
deletes are final, and so are an import's inserts: `records.import` writes a batch (≤500 rows,
matched by the key or one attribute; a row matching several records fails) all or none, logs each
record it updated as a `record_updated` (the `activityIds` it returns, undoable) and one
`records_imported` entry of counts. A workspace plugin's delete logs nothing and is final: undo
refuses a change to it made before (`pluginDeletedSince`, checked again inside the undo's
transaction). A page offers undo with `useUndo()`'s toast (`components/activity/use-undo.ts`),
never a hand-rolled inverse write. A plain click on a link to a record (`RecordPeekLink`:
`RecordLink`, the grid's open column) peeks at it in a sheet over the page (`record-peek.tsx`, a
stack of ≤10); ⌘, Ctrl, Shift or middle click opens its page.

Counts and totals are the source's: `records.aggregate` groups and measures in one read-only
statement (`datasource/compile-aggregate.ts`), and every chart or stat reads it (the chart view, the
host's `AggregateChart`/`AggregateStat`, spec `chart`/`aggregateStat` nodes), never paging records
to count. recharts lives only in `packages/ui` (`series-chart.tsx`); the app loads it with
`next/dynamic` (`components/charts/series-chart.tsx`), since view types bind with the page.

### Copilot threads

A thread is an agent session (`packages/service/src/agent/sessions.ts`): the `agent` namespace
starts, steers and deletes it, for people only. The browser reads what it says only from the relay
(`/api/agent/[workspace]/threads/[threadId]/events`, SSE of the contract's `ThreadEvent`, history
then live, resumed by `Last-Event-ID`), never from the platform. Every session gets its MCP URL
(`AGENT_MCP_ORIGIN` or the app's, + `/api/mcp`) and its token in its own vault at create; the token
is rotated before every message, and a delete tombstones the row first and purges after the
response.

The agent reaches dataembed only through its MCP tools (`agents/dataembed/agent.md`, permission
policy `always_allow`): dataembed is the gate, so an irreversible call waits as an approval
(`agent/approval-requests.ts`) whoever asks. Every platform call goes through `agent/platform.ts`
(tests: `testing/fake-agent-platform.ts`); `ant apply` never runs with `--force` or `--prune`. A
plugin action starts a job with `ctx.agent.startJob` and answers `{ kind: "job" }`; the host sets
its budget (`agent/budgets.ts`), it acts as the person who ran the action with that call's scope,
and no automation starts one. Its progress is the records its session's activity entries name.
Cron routes answer through `serveCron` (`cron.ts`: the bearer, one 401). The webhook and the agent
cron trust no payload: they read the session from the platform and sync
the row (`agent/session-state.ts`). A finished job's session is deleted; a removed member's and a
leaver's are retired; a deleted workspace's are deleted before it is, or the delete is refused.

## Commands

```bash
pnpm dev              # start all
pnpm dev:web          # web only
pnpm build            # build all
pnpm verify           # typecheck · lint · format · test (the gate)
pnpm lint             # oxlint (ultracite presets, every rule an error)
pnpm typecheck        # tsc (apps/web generates Next's route types first: next typegen)
pnpm test             # node:test
pnpm format:fix       # oxfmt --write
pnpm agent:smoke      # one real agent thread (owner only: real tokens, never CI or an agent)

# DB (requires POSTGRES_URL pointing at a running Postgres — run your own)
pnpm db:push          # push Drizzle schema
pnpm db:push-remote   # push schema to prod (reads .env.production.local) — never from an agent
pnpm db:studio        # drizzle studio
```

## Env

Uses `.env.local` then `.env` at root (`dotenv -e ../../.env.local -e ../../.env`).
`packages/service/src/env.ts` parses that package's keys once; every key is optional or defaulted,
so a missing one disables a feature instead of crashing boot. Anything added there also belongs in
`turbo.json` `globalEnv`: turbo hashes `.env` itself (`globalDependencies`), but only `globalEnv`
lets a key set in the real environment (CI, a host) through to a task and into its cache hash.

Required: `POSTGRES_URL` (PostgreSQL 15+), `BETTER_AUTH_SECRET`; `BETTER_AUTH_URL` when serving
from any origin other than `localhost:$PORT` or Vercel (else sign-up fails with `INVALID_ORIGIN`).

Recommended in production: `DATA_ENCRYPTION_KEY`, and `RESEND_API_KEY` (password reset can't send
email without it; development logs the link). Optional: `ANTHROPIC_API_KEY` /
`ANTHROPIC_AGENT_ID` / `ANTHROPIC_ENVIRONMENT_ID` (the Managed Agents agent; without them AI is
off), `ANTHROPIC_WEBHOOK_SIGNING_KEY` and `AGENT_MCP_ORIGIN` (agent session webhooks, and where
sessions reach `/api/mcp`), `CRON_SECRET` (the bearer the cron routes require), `OPERATOR_EMAILS`
(who lets people in from the waitlist; sign-up is invite-only while any is set, and on Vercel
while none is, so only invitations get in; open locally when unset),
`SAMPLE_DATABASE_URL` / `SAMPLE_DATABASE_CA` (the sample database server; local only for now),
`DATA_SOURCE_ALLOW_PRIVATE_HOSTS` (dev only; data sources only, never page fetches), `GITHUB_*` for
GitHub sign-in. Crons are declared in `apps/web/vercel.json` (the Vercel project's root directory
is `apps/web`).

The sign-up gate is `auth/sign-up-gate.ts`, in better-auth's `user.create.before`, comparing by
`lower(email)`: operators, approved waitlist addresses and pending invitations get in; anyone else
gets `SIGN_UP_NOT_APPROVED` (GitHub's lands on `/auth/register?error=`). Operators act through
`waitlist.*` and on `/operator` only once verified (`auth/operators.ts`); a test that needs the
gate imports `testing/invite-only-env` first.
