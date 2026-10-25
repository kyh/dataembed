# AGENTS.md

**dataembed** turns a plain-English query into a verified, structured dataset: multi-provider
web search, criteria the pipeline checks with cited evidence, enrichment columns, CSV/JSON
export. One Next.js app, one typed backend (oRPC · better-auth · Drizzle · Postgres), and a
durable [eve](https://www.npmjs.com/package/eve) agent that runs the build. This is the
tool-agnostic guide for coding agents — meant to be run, not just read. Claude also reads
`CLAUDE.md`; both point back here.

## Quickstart (headless)

There is no bootstrap script: you bring your own Postgres.

```sh
pnpm install
cp .env.example .env
# then edit .env:
#   POSTGRES_URL      → a Postgres you are already running
#   BETTER_AUTH_SECRET → openssl rand -base64 32
pnpm db:push          # push the Drizzle schema into that database
pnpm dev:web          # → http://localhost:3000
```

Liveness (no database needed — the auth pages don't touch it):

```sh
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3000/auth/login   # 200
```

Requires Node 24 and pnpm 12. There is no `pnpm db:start`, no `db:seed` and no `db:reset`
in this repo — `pnpm db:push` against a running Postgres is the whole data-layer setup.
`packages/db` talks to a plain Postgres via the `postgres` driver; there is no Supabase.

## Fresh clone & remote sessions

Everything but `node_modules` and `.env` is committed. `.codex/environments/environment.toml`
is the only cloud-runner descriptor and it runs `pnpm i` on clone — it does **not** provision a
database, so a sandbox without Postgres can run `pnpm verify` and `pnpm build` but not any
authed or data flow.

## Login

**There is no seeded user.** Nothing in this repo creates one. Register through the UI at
`/auth/register` (email + password, min 8 chars), or straight over HTTP:

```sh
curl -s -i -X POST localhost:3000/api/auth/sign-up/email \
  -H 'content-type: application/json' \
  -d '{"email":"dev@dataembed.local","password":"password123","name":"Dev"}' | grep -i set-cookie
```

Sign-up creates a personal organization through better-auth's `user.create.after` hook, so it
needs a reachable `POSTGRES_URL`. Hand the returned cookie to `agent-browser` or `curl` for
headless authenticated checks. "Continue with GitHub" only renders when both
`GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` are set; there is no offline OAuth emulator here.

## Environment

`.env` at the repo root; every app loads it via `dotenv -e ../../.env`. See `.env.example` for
the annotated list.

| Key                                                      | Needed for                                                      |
| -------------------------------------------------------- | --------------------------------------------------------------- |
| `POSTGRES_URL`                                           | **Required.** Everything persistent.                            |
| `BETTER_AUTH_SECRET`                                     | **Required.** Sessions, and the hashed-IP anonymous rate limit. |
| `AI_GATEWAY_API_KEY`                                     | Any actual webset run — planning, search, verification.         |
| `EXA_API_KEY` · `PARALLEL_API_KEY` · `FIRECRAWL_API_KEY` | Optional extra search providers; results are rank-fused.        |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`              | Shows and wires the GitHub sign-in button.                      |
| `RESEND_API_KEY` / `EMAIL_FROM`                          | Real password-reset email; unset, links are logged server-side. |
| `SEARCH_*`                                               | Model ids and per-run caps. All have defaults.                  |

Missing keys disable a feature rather than crashing boot — `packages/service/src/env.ts` parses the
package's whole environment once, with a default or `optional()` for every key. Anything added
there must also go in `turbo.json`'s `globalEnv`, or turbo's cache hash ignores it and you get
stale builds after changing a value.

**Without `AI_GATEWAY_API_KEY` a webset stalls at "processing" forever.** A browser-driving
agent with no key can still exercise create → redirect → results shell, but no rows appear.

## Verify a change end-to-end

Static gate:

```sh
pnpm verify           # typecheck · lint · format · test
```

Two things to know about it:

- **CI runs the same gate.** `.github/workflows/ci.yml` runs typecheck, lint, format, test and
  build on every PR; `pnpm verify` locally is the same minus the build.
- **`pnpm build` is not a typecheck.** `apps/web/next.config.ts` sets
  `typescript.ignoreBuildErrors: true`, so type errors reach Vercel unless `pnpm typecheck` ran.
- `pnpm test` is `node:test` files under `packages/service/src/auth/` and `apps/web/src/` — slug
  helpers, the better-auth/Drizzle schema-agreement guard, where the session check runs, cookie
  and RPC-origin checks. Only the active-organization suite needs a database: it runs against a
  real Postgres when `TEST_POSTGRES_URL` points at one with the schema pushed (CI sets it) and
  skips otherwise. The search pipeline has no coverage. Treat a green `test` as "nothing obvious
  broke", not a net.
- **Lint is a clean gate.** `oxlint.config.ts` extends the ultracite presets
  (`ultracite/oxlint/core`, `react`, `next`, `anti-slop`); every rule is an error and `lint`
  fails on the first one. `no-await-in-loop` is the one deliberate override (sequential awaits
  are intentional); `apps/web/agent/tools/**` keeps snake_case filenames because eve derives
  tool names from them. Prefer fixing code over `oxlint-disable` comments; when a rule is
  genuinely wrong for a line, disable that line with a `-- reason`.

Runtime — drive the real UI with [agent-browser](https://github.com/vercel-labs/agent-browser).
`apps/web` on :3000 is the only runtime surface:

```sh
agent-browser open http://localhost:3000
agent-browser snapshot            # accessibility tree; the hero form is
                                  #   textbox "Describe your search"
                                  #   button  "Generate webset"
agent-browser fill @e57 "AI startups in San Francisco that raised a Series A"
agent-browser click @e51          # → creates an anonymous webset
agent-browser get url             # expect /results/<uuid>
agent-browser screenshot /tmp/results.png
```

Refs (`@eN`) are assigned per snapshot — always snapshot first, never reuse the ones above.
If dev picked a different port because 3000 was busy, read it from the `pnpm dev:web` output.

Anonymous sessions are capped (`SEARCH_ANON_SESSIONS_PER_HOUR`, default 3 per IP-hash per
hour) — a loop of runs will start returning `TOO_MANY_REQUESTS`. Sign in to lift it; ids
created while signed out are claimed automatically on first authenticated page load.

Routes worth exercising: `/` (hero) · `/auth/login` · `/auth/register` · `/websets` (list,
rename, delete) · `/new` (create form) · `/results/:id` (grid, add-column, run controls) ·
`/docs`. Don't stop at typecheck — open the flow and look at it.

### Social cards and the og:video

`src/lib/page-metadata.ts` builds the marketing and docs pages' title, canonical, Open Graph and Twitter tags
(a page's `openGraph` replaces the root's whole object, site card included, so the builder
restates it). Docs pages get their own card from `app/og/docs/[...slug]/route.tsx`, plus
TechArticle + BreadcrumbList JSON-LD and a sitemap `lastModified` from git (on Vercel that
needs `VERCEL_DEEP_CLONE=true`, or every page reads as the shallow clone's commit). Auth,
dashboard and results pages are `noindex`.

The home page's og:video, `public/og/og.mp4` (+ `og-poster.jpg`), is the results page's real
`WebsetTable` filling in row by row, then the logo over the tagline as its end beat, from a
scene at `src/app/og-scene/page.scene.tsx`. That route only exists while `OG_SCENE=1` adds
`scene.tsx` to `pageExtensions`, so no build ships it. Re-record with `pnpm -F @repo/web og:video` (needs `.env`, ffmpeg and a Playwright
Chromium; it starts its own dev server on :3123), then bump `ogVideo.uploadDate`.

## Platform matrix

| Surface                      | Dev command                | Agent-verifiable at runtime?                                        |
| ---------------------------- | -------------------------- | ------------------------------------------------------------------- |
| Web (Next.js, :3000)         | `pnpm dev:web`             | **Yes** — headless via agent-browser                                |
| eve agent (`apps/web/agent`) | runs inside `pnpm dev:web` | Indirectly — via `/results/:id`, and only with `AI_GATEWAY_API_KEY` |

There is no mobile, desktop or extension app here. The agent is driven through
`/api/sessions/:id/stream`; the results page consumes that stream and refetches on activity.

## Rules that matter

- **Mutations go through oRPC or the better-auth client — never Next Server Actions.** Each
  mutation invalidates the specific query keys it affects in its own `onSuccess`; there is no
  global invalidate-everything cache (see `apps/web/src/orpc/query-client.ts`).
- **Auth gating is per-page, on purpose.** Every page under `(dashboard)` calls
  `requireUser("/literal-path")` itself (behind `<Suspense>`) and the layout renders defensively;
  that is the gate. `apps/web/src/proxy.ts` only adds an optimistic 307 to login when no session
  cookie is present (`getSessionCookie`), for the paths in `src/auth/protected-routes.ts` and its
  matcher. A new protected page goes in both. Don't move the real check into the proxy: an
  earlier middleware gate didn't deploy alongside eve's services config, so the page must hold.
- **Cache Components and Partial Prefetching are on** (`cacheComponents`, `partialPrefetching` in
  `apps/web/next.config.ts`). Request data (`headers()`, the session, `params`, `searchParams`,
  `usePathname`) sits inside `<Suspense>` so each route's shell prerenders; the build fails
  otherwise, and route segment `dynamic`/`revalidate` exports are not allowed. Docs pages export `ensureStatic = "navigation"` so an unknown slug still 404s.
- **No `any`, no non-null `!`, no `as` casts.** Kebab-case filenames. Model state so illegal
  states can't be represented.
- **`pnpm db:push` is destructive on a dirty database** — the schema has five enums and eight
  tables with cascading FKs. `pnpm db:push-remote` targets production; never run it from an
  agent session.
- Dates rendered in `apps/web` go through `apps/web/src/lib/format.ts`, which pins locale and
  zone so server and client renders can't disagree. The vendored `packages/datagrid` keeps its
  own formatters, pinned to a locale but not a zone — its dates are built from local calendar
  parts, so forcing UTC there would shift the displayed day.

## Map

```
apps/web/src/app/
  (marketing)/     landing, privacy, terms
  (auth)/auth/     login · register · password-reset · password-update
  (dashboard)/     websets (list) · new (create)
  results/[id]/    the grid, run controls, eve stream consumer
  (docs)/docs/     fumadocs, content in apps/web/content/docs
  api/             auth · orpc · sessions/:id/{stream,export} · search (docs index)
apps/web/agent/    the eve agent: instructions, tools, channels
packages/contract/ the oRPC contract (inputs, outputs, OpenAPI meta) clients type against
packages/service/  implements it: oRPC routers, better-auth, env, the search pipeline (src/search)
packages/db/       Drizzle schema + client (src/drizzle-schema.ts is the app's tables)
packages/ui/       shadcn base-vega components (Base UI)
packages/datagrid/ vendored TanStack-table grid
```

`CLAUDE.md` carries the Claude-specific conventions and the short command list.
