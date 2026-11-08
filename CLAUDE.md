# Agent Instructions

## Agent-driven development

Read [AGENTS.md](./AGENTS.md) first — it is the runnable guide: quickstart, env matrix, how to
sign in without a browser, and how to verify a change against the real UI. Read
[ARCHITECTURE.md](./ARCHITECTURE.md) before changing data sources, the record service, plugins or
agents. This file only adds the Claude-specific conventions below.

Gate every change with `pnpm verify` (typecheck · lint · format · test). CI runs the same steps
plus a frozen-lockfile install, a schema push that a second push must leave unchanged
(`pnpm -F db push:check`), `pnpm build` and the copilot's `pnpm -F @repo/web build:eve`, and a
`runtime` job runs the runtime suite against `next start` with `start:eve` beside it, and a
`runtime-dev` job runs the MCP e2e and the data-sources check against `next dev`
(`.github/workflows/ci.yml`, on every PR and every push to main).

**`pnpm lint` is a clean gate.** `oxlint.config.ts` extends the ultracite presets (core, react,
anti-slop, and next for `apps/web` and `packages/service`); every rule is an error, and so is a
disable directive that suppresses nothing. Fix the code, don't add config overrides; a
`// oxlint-disable-next-line rule -- why` needs a stated reason.

## Project Overview

Turborepo monorepo with pnpm. An AI-native, customizable CRM: a Next.js app with oRPC, Drizzle on
Postgres, better-auth (workspace = organization), customer Postgres data sources, plugins, and an
eve copilot; external agents connect over MCP.

## Structure

- `apps/web/` - Next.js app (fumadocs for docs, the eve copilot under `agent/`)
- `packages/contract` - oRPC contract: zod inputs, DTO outputs, OpenAPI meta, the shared CRM
  schemas in `src/crm/` (values, attributes, filters, views), page layouts in `src/layout/` and the
  slot catalog in `src/plugin/slots.ts` (client-safe)
- `packages/service` - implements the contract: routers (`src/routers`), auth, OAuth for MCP
  clients (`src/oauth`), parsed `env.ts`, data sources (`src/datasource`: the Postgres reader
  and writer), the sample database (`src/sample`), the record service and metadata (`src/crm`), the plugin runtime
  (`src/plugins`), run engine (`src/runs`), AI model factory (`src/ai`), API keys, agent tools and
  the MCP server
- `packages/plugin-sdk` - the plugin API: `./manifest`, `./server`, `./app`, `./errors`,
  `./contributions/*`, plus shared helpers (`./model-error`, `./util`, `./testing`)
- `packages/bundled-plugins` - the composition root: `BUNDLED_MANIFESTS` and the server and app
  maps
- `plugins/*` - the first-party plugins: core-fields, core-record, core-home, core-nav,
  postgres-source, crm-starter, kanban, copilot, ai-enrich, web-search, copilot-instructions. One
  more is only a manifest in `packages/bundled-plugins/src/core`: core-views (its table binding is
  in-app, `apps/web/src/plugins/core-views.tsx`). That makes 12. Of our
  packages, plugins import only plugin-sdk, contract, ui, datagrid (lint-enforced)
- `packages/db` - Drizzle schema + client
- `packages/ui` - shadcn `base-vega` registry (Base UI primitives, sonner) + `components/ai`
  - `src/components/*` — primitives, `src/styles/globals.css` — tokens (`shadcn add` puts any
    hooks or utils a component brings in `src/hooks`, `src/lib`)
  - Add components: `cd packages/ui && pnpm dlx shadcn@latest add <name>`
- `packages/datagrid` - vendored tablecn data grid (TanStack Table v9)

### Contract-first API

`@repo/contract` is the single source of truth: each feature has a `<feature>-schema.ts` (zod
inputs, DTO interfaces) and a `<feature>-contract.ts` (procedures on `oc` from `@orpc/contract`,
each declaring who may call it in its `access` meta), registered in `src/index.ts`. A procedure
agents may call (`callers: "agents"`) is an MCP and copilot tool by that alone, built from the
contract (`src/agent-catalog.ts`); one only people may call is an excluded operation, with its
`reason`. Outputs are `.output(type<T>())`: compile-time only, so nothing validates them at
runtime — handlers must return explicit projections (see `packages/service/src/crm/dto.ts`) so
secrets never leak.
`@repo/service` implements the contract with `os = implement(contract)`; workspace procedures go
through `os.<ns>.use(requireWorkspace)`, which resolves a session (in the workspace the request
names by slug, `x-dataembed-workspace`, once the person is checked to be a member), API key,
connected app (OAuth) or copilot token into `context.workspace` and enforces the declared access
before input validation. Every page of a workspace sits below its slug
(`apps/web/src/app/(app)/[workspace]`): links are built with the slug
(`@repo/contract/workspace/workspace-paths`, `useWorkspaceSlug()`), and pages gate themselves
with `requireMember`. Mount routers in `root-router.ts`; `os.router` fails to compile if a
procedure is missing or mistyped. Feature routers stay plain objects. Clients type against
`ContractClient` and the schema files' DTOs; only server code (route handlers, RSC, the eve
copilot's tools, the MCP route) imports `@repo/service`.

### Mutation path

Mutations go through oRPC or the better-auth client — never Next Server Actions. What a write
does to the cached reads lives in one table, `apps/web/src/orpc/mutation-effects.ts`: for every
write procedure of the contract (TypeScript requires an entry; `READ_PROCEDURES` lists the rest,
and its test holds both to the access meta) the reads it invalidates, the reads of what it ended
that it retires, the cache writes that stand in for a refetch, and what it refreshes when refused
(CONFLICT, NOT_FOUND, FORBIDDEN). The query client's MutationCache applies it once, for every
mutation, by the mutation key oRPC sets (`query-client.ts`), along with the defaults: an error
toast (`meta: { errorToast: false }` when the caller shows the failure itself) and a write's
`warning`. The copilot applies the same table when a tool call finishes
(`plugins/copilot/src/copilot-writes.ts`, through the host's `applyAgentCalls`).
The refetches don't hold the mutation up: it resolves once the server answered (a dialog closes
at once). A mutation whose page needs the changed reads first (a control showing the value asked
for, a form compared with what's stored) returns `readsRefreshed(client, keys)` from its own
`onSettled`, which joins the effects' refetches and keeps it pending until they land. So a
mutation's own options declare only what is its own (navigation after a create, its toast, an
optimistic row, the reads it waits for) and never call `invalidateQueries`; only a refresh that
no write causes (a run's progress, a copilot turn) is made where it happens. Keys are always the
partial-match `.key()` (a family, or one entity's reads: `.key({ input: { dataSource } })`), never
`queryKey({ input })` and never everything. Every write is a mutation
(`orpc.<ns>.<proc>.mutationOptions()`): a raw `.call()` would bypass the table.

## Commands

```bash
pnpm dev              # start all
pnpm dev:web          # web only
pnpm build            # build all
pnpm -F @repo/web build:eve # compile the eve copilot (self-hosting; CI checks it)
pnpm verify           # typecheck · lint · format · test (the gate)
pnpm lint             # oxlint (ultracite presets, every rule an error)
pnpm typecheck        # tsc (apps/web generates Next's route types first: next typegen)
pnpm test             # node:test
pnpm format:fix       # oxfmt --write

# DB (requires POSTGRES_URL pointing at a running Postgres — run your own)
pnpm db:push          # push Drizzle schema
pnpm db:push-remote   # push schema to prod (reads .env.production.local) — never from an agent
pnpm db:studio        # drizzle studio
```

## Env

Uses `.env` at root. Apps load via `dotenv -e ../../.env`. `packages/service/src/env.ts` parses
that package's keys once; every key is optional or defaulted, so a missing one disables a feature
instead of crashing boot. Anything added there also belongs in `turbo.json` `globalEnv`: turbo
hashes `.env` itself (`globalDependencies`), but only `globalEnv` lets a key set in the real
environment (CI, a host) through to a task and into its cache hash.

Required: `POSTGRES_URL` (PostgreSQL 15+), `BETTER_AUTH_SECRET`; `BETTER_AUTH_URL` when serving
from any origin other than `localhost:$PORT` or Vercel (else sign-up fails with `INVALID_ORIGIN`).

Recommended in production: `DATA_ENCRYPTION_KEY`, and `RESEND_API_KEY` (password reset can't send
email without it; development logs the link). Optional: `AI_GATEWAY_API_KEY` /
`AI_DEFAULT_MODEL` (workspaces can bring their own Anthropic/OpenAI key instead), `EXA_*` /
`PARALLEL_*` / `FIRECRAWL_*` (web-search plugin fallbacks), `DATA_SOURCE_ALLOW_PRIVATE_HOSTS`
(dev only; data sources only, never page fetches), `GITHUB_*` for GitHub sign-in.
