# Agent Instructions

## Agent-driven development

Read [AGENTS.md](./AGENTS.md) first — it is the runnable guide: quickstart, env matrix, how to
sign in without a browser, and the agent-browser recipe for verifying a change against the real
UI. This file only adds the Claude-specific conventions below.

Gate every change with `pnpm verify` (typecheck · lint · format · test). CI runs the same steps
plus `pnpm build` (`.github/workflows/ci.yml`, on every PR and every push to main).

**`pnpm lint` is a clean gate.** `oxlint.config.ts` extends the ultracite presets (core, react,
next, anti-slop); every rule is an error. Fix the code, don't add config overrides; a
`// oxlint-disable-next-line rule -- why` needs a stated reason.

## Project Overview

Turborepo monorepo with pnpm. Next.js app with oRPC, Drizzle ORM on Postgres, better-auth, and
an eve agent that builds websets.

## Structure

- `apps/web/` - Next.js app (fumadocs for docs, eve agent under `agent/`)
- `packages/contract` - oRPC contract: zod inputs, outputs, OpenAPI meta (client-safe)
- `packages/service` - implements the contract: oRPC routers, better-auth, parsed `env.ts`, the
  search pipeline (`src/search`)
- `packages/db` - Drizzle schema + client
- `packages/ui` - shadcn `base-vega` registry (Base UI primitives, sonner)
  - `src/components/*` — primitives, `src/lib/*` — utils, `src/styles/globals.css` — tokens
  - Add components: `cd packages/ui && pnpm dlx shadcn@latest add <name>`
- `packages/datagrid` - vendored TanStack-table grid

### Contract-first API

`@repo/contract` is the single source of truth: `search/search-schema.ts` holds the zod inputs and
`search/search-contract.ts` the procedures, built on `publicBase` / `protectedBase` from `base.ts`
(both plain `oc` — the contract declares no errors) and registered in `src/index.ts`. Outputs are
`.output(type<T>())`: a compile-time-only type written in the contract, so nothing validates it at
runtime and `/openapi.json` describes no response body. `@repo/service` implements it with
`os = implement(contract)`: session-bound procedures go through
`const authed = os.search.use(requireSession)` (`authed.<proc>.handler(...)`), public ones implement
`os.search.<proc>` directly and check webset access in the handler. Mount in `root-router.ts`;
`os.router` fails to compile if a procedure is missing or mistyped. Implementer-level `.use` runs
before input validation (anonymous → UNAUTHORIZED); procedure-level `.use` runs after. Feature
routers stay plain objects — `os.search.router()` re-applies implementer middleware, so it would
run twice. Clients type against `ContractClient` / `RouterInputs` / `RouterOutputs` from
`@repo/contract`; only server code (route handlers, RSC, the eve agent's tools) imports
`@repo/service`, through the subpaths its `exports` map lists. Layout follows oRPC's Hybrid
monorepo recipe.

### Mutation path

Mutations go through oRPC or the better-auth client — never Next Server Actions. Each mutation
invalidates the specific query keys it affects in its own `onSuccess` (e.g.
`queryClient.invalidateQueries({ queryKey: orpc.search.listSessions.key() })`). Always the
partial-match `.key()`, never `queryKey({ input })` — the latter matches only a query registered
with that exact input. There is no global invalidate-everything cache in
`apps/web/src/orpc/query-client.ts`. Raw `client.search.*()` calls bypass react-query entirely, so
they must invalidate by hand.

## Commands

```bash
pnpm dev              # start all
pnpm dev:web          # web only
pnpm build            # build all
pnpm verify           # typecheck · lint · format · test (the gate)
pnpm lint             # oxlint (ultracite presets, every rule an error)
pnpm typecheck        # tsc
pnpm test             # node:test — do not add vitest or jest
pnpm format:fix       # oxfmt --write

# DB (requires POSTGRES_URL pointing at a running Postgres — run your own)
pnpm db:push          # push Drizzle schema
pnpm db:push-remote   # push schema to prod (reads .env.production.local) — never from an agent
pnpm db:studio        # drizzle studio
```

## Env

Uses `.env` at root. Apps load via `dotenv -e ../../.env`. `packages/service/src/env.ts` parses
that package's keys once; every key is optional or defaulted, so a missing one disables a feature
instead of crashing boot. Anything added there also belongs in `turbo.json` `globalEnv`.

Required: `POSTGRES_URL`, `BETTER_AUTH_SECRET`

Optional: `AI_GATEWAY_API_KEY` (required for a webset to actually run), `EXA_*`/`PARALLEL_*`/
`FIRECRAWL_*` search providers, `GITHUB_*` for OAuth, `RESEND_API_KEY` for reset email.
