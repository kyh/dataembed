# Agent Instructions

## Project Overview

Turborepo monorepo with pnpm. Next.js app with tRPC, Supabase, Drizzle ORM.

## Structure

- `apps/web/` - Next.js app (fumadocs for docs, ai-sdk, motion)
- `packages/api` - tRPC routers, better-auth, Stripe
- `packages/db` - Drizzle schema, Supabase client
- `packages/ui` - shadcn `base-vega` registry (Base UI primitives, sonner)
  - `src/components/*` — primitives, `src/lib/*` — utils, `src/styles/globals.css` — tokens, `src/hooks/*` — hooks
  - Add components: `cd packages/ui && pnpm dlx shadcn@latest add <name>`

## Commands

```bash
pnpm dev              # start all
pnpm dev:web          # web only
pnpm build            # build all
pnpm lint             # oxlint
pnpm typecheck        # tsc
pnpm format:fix       # oxfmt --write

# DB
pnpm db:start         # start local supabase
pnpm db:stop          # stop supabase
pnpm db:push          # push schema to local
pnpm db:push-remote   # push schema to prod
pnpm -F db studio     # drizzle studio
```

## Env

Uses `.env` at root. Apps load via `dotenv -e ../../.env`.

Required: `POSTGRES_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`

Optional: `STRIPE_*`, `GITHUB_*` for auth/payments
