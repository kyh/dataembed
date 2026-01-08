# Agent Instructions

## Project Overview

Turborepo monorepo with pnpm. Next.js app with tRPC, Supabase, Drizzle ORM.

## Structure

- `apps/nextjs` - Next.js app (fumadocs for docs, ai-sdk, motion)
- `packages/api` - tRPC routers, better-auth, Stripe
- `packages/db` - Drizzle schema, Supabase client
- `packages/ui` - shadcn/ui components (radix, react-hook-form, sonner)

## Commands

```bash
pnpm dev              # start all
pnpm dev-nextjs       # nextjs only
pnpm build            # build all
pnpm lint             # eslint
pnpm typecheck        # tsc
pnpm format-fix       # prettier

# DB
pnpm db-start         # start local supabase
pnpm db-stop          # stop supabase
pnpm db-push          # push schema to local
pnpm db-push-remote   # push schema to prod
pnpm -F db studio     # drizzle studio

# UI
pnpm gen-ui           # add shadcn components
```

## Env

Uses `.env` at root. Apps load via `dotenv -e ../../.env`.

Required: `POSTGRES_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`

Optional: `STRIPE_*`, `GITHUB_*` for auth/payments

## Issue Tracking

This project uses **bd** (beads) for issue tracking. Run `bd onboard` to get started.

## Quick Reference

```bash
bd ready              # Find available work
bd show <id>          # View issue details
bd update <id> --status in_progress  # Claim work
bd close <id>         # Complete work
bd sync               # Sync with git
```

## Landing the Plane (Session Completion)

**When ending a work session**, you MUST complete ALL steps below. Work is NOT complete until `git push` succeeds.

**MANDATORY WORKFLOW:**

1. **File issues for remaining work** - Create issues for anything that needs follow-up
2. **Run quality gates** (if code changed) - Tests, linters, builds
3. **Update issue status** - Close finished work, update in-progress items
4. **PUSH TO REMOTE** - This is MANDATORY:
   ```bash
   git pull --rebase
   bd sync
   git push
   git status  # MUST show "up to date with origin"
   ```
5. **Clean up** - Clear stashes, prune remote branches
6. **Verify** - All changes committed AND pushed
7. **Hand off** - Provide context for next session

**CRITICAL RULES:**
- Work is NOT complete until `git push` succeeds
- NEVER stop before pushing - that leaves work stranded locally
- NEVER say "ready to push when you are" - YOU must push
- If push fails, resolve and retry until it succeeds

