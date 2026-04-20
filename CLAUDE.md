# Agent Instructions

## Project Overview

Turborepo monorepo with pnpm. Next.js app with tRPC, Drizzle ORM on Postgres, better-auth.

## Structure

- `apps/web/` - Next.js app (fumadocs for docs, ai-sdk, motion)
- `packages/api` - tRPC routers, better-auth
- `packages/db` - Drizzle schema + client
- `packages/ui` - shadcn `base-vega` registry (Base UI primitives, sonner)
  - `src/components/*` — primitives, `src/lib/*` — utils, `src/styles/globals.css` — tokens
  - Add components: `cd packages/ui && pnpm dlx shadcn@latest add <name>`

## Commands

```bash
pnpm dev              # start all
pnpm dev:web          # web only
pnpm build            # build all
pnpm lint             # oxlint
pnpm typecheck        # tsc
pnpm format:fix       # oxfmt --write

# DB (requires POSTGRES_URL pointing at a running Postgres — run your own)
pnpm db:push          # push Drizzle schema
pnpm db:push-remote   # push schema to prod (reads .env.production.local)
pnpm db:studio        # drizzle studio
```

## Env

Uses `.env` at root. Apps load via `dotenv -e ../../.env`.

Required: `POSTGRES_URL`, `BETTER_AUTH_SECRET`

Optional: `GITHUB_*` for OAuth
