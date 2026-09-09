# Agent Instructions

## Agent-driven development

Read [AGENTS.md](./AGENTS.md) first — it is the runnable guide: quickstart, env matrix, how to
sign in without a browser, and the agent-browser recipe for verifying a change against the real
UI. This file only adds the Claude-specific conventions below.

Gate every change with `pnpm verify` (typecheck · lint · format · test). Nothing in CI runs it —
`.github/workflows/` holds only the @claude mention bot.

**`pnpm lint` is a clean gate.** `oxlint.config.ts` extends the ultracite presets (core, react,
next, anti-slop); every rule is an error. Fix the code, don't add config overrides; a
`// oxlint-disable-next-line rule -- why` needs a stated reason.

## Project Overview

Turborepo monorepo with pnpm. Next.js app with oRPC, Drizzle ORM on Postgres, better-auth, and
an eve agent that builds websets.

## Structure

- `apps/web/` - Next.js app (fumadocs for docs, eve agent under `agent/`)
- `packages/api` - oRPC routers, better-auth, parsed `env.ts`, the search pipeline (`src/search`)
- `packages/db` - Drizzle schema + client
- `packages/ui` - shadcn `base-vega` registry (Base UI primitives, sonner)
  - `src/components/*` — primitives, `src/lib/*` — utils, `src/styles/globals.css` — tokens
  - Add components: `cd packages/ui && pnpm dlx shadcn@latest add <name>`
- `packages/datagrid` - vendored TanStack-table grid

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

Uses `.env` at root. Apps load via `dotenv -e ../../.env`. `packages/api/src/env.ts` parses that
package's keys once; every key is optional or defaulted, so a missing one disables a feature
instead of crashing boot. Anything added there also belongs in `turbo.json` `globalEnv`.

Required: `POSTGRES_URL`, `BETTER_AUTH_SECRET`

Optional: `AI_GATEWAY_API_KEY` (required for a webset to actually run), `EXA_*`/`PARALLEL_*`/
`FIRECRAWL_*` search providers, `GITHUB_*` for OAuth, `RESEND_API_KEY` for reset email.
