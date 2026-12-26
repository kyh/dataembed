# Development

How to bring the app up, sign in, and run every command. [testing.md](../internals/testing.md)
says how to check a change.

## Quickstart (headless)

```sh
pnpm install
pnpm bootstrap        # .env, a local Postgres (no Docker), the schema, the seeded dev user
pnpm dev:web          # → http://localhost:3000
```

`pnpm bootstrap` is safe to re-run. When there is no `.env`, it copies `.env.example` (the local
defaults) with a fresh `BETTER_AUTH_SECRET`. `pnpm db:start` runs local Supabase as a native process, Postgres alone
(`packages/db/supabase/config.toml`), and writes `POSTGRES_URL`, `TEST_POSTGRES_URL` (a `test`
database on the same server, which only the test suites use) into the gitignored `.env.database`, which wins over `.env`. Then `pnpm db:push`
pushes the schema to the dev database and to `test`, creating it when missing, and `pnpm db:seed`
seeds. `pnpm db:stop` keeps the data; `pnpm db:reset` rebuilds it empty, pushes and seeds. The CLI
keeps one stack per checkout and git branch, each on a port of its own, so a new branch or worktree
starts with an empty database (`pnpm bootstrap` there) and never fights another over a port: never
pin a `port` in `config.toml`. The native runtime needs macOS 14+ on Apple silicon or Linux with glibc
2.35+. Elsewhere, set `POSTGRES_URL` to a Postgres 15+ of your own and run
`pnpm db:push && pnpm db:seed`; its login needs `CREATEROLE` for the seeded demo.

Liveness: `curl -s -o /dev/null -w '%{http_code}\n' localhost:3000/auth/login` → `200`.

## Fresh clone and cloud sessions

A clone has everything but `node_modules`, `.env` and `.env.database`.
`.codex/environments/environment.toml` runs `pnpm i` only: until `pnpm bootstrap`, a sandbox runs
`pnpm verify` but no authed or data flow, and `pnpm build` only with the placeholders CI sets (a
`POSTGRES_URL` such as `postgresql://placeholder@127.0.0.1:5432/placeholder` and a
`BETTER_AUTH_SECRET` of 32+ characters), since the build loads the database client, which throws
without one. Four things a cloud sandbox gets wrong, and their fixes:

- **Node.** The repo needs Node 26 (`engines`), and eve refuses anything older than 24. pnpm
  downloads Node 26 and runs every script on it (`runtimeOnFail` in `pnpm-workspace.yaml`); only a
  bare `node` uses the one on `PATH`. In Claude's cloud sessions the SessionStart hook in
  `.claude/settings.json` runs `pnpm install`.
- **Postgres as root.** Postgres refuses to run as root, which is how cloud sessions run, so
  `pnpm db:start` fails with "PostgreSQL cannot be run as root". In Claude's cloud sessions the
  SessionStart hook creates a `supabase-postgres` user and exports `SUPABASE_NATIVE_POSTGRES_USER`
  for it; anywhere else that runs as root, export it naming any unprivileged user, then
  `pnpm bootstrap`.
- **`Exec format error` from turbo.** Where install scripts are blocked, the pnpm that
  `packageManager` pins stays a shell placeholder that turbo can't exec, so every `pnpm` script
  that runs turbo fails (`pnpm typecheck`, `pnpm test`, `pnpm verify`). Finish pnpm's own install
  once, `node ~/.local/share/pnpm/.tools/pnpm/*/node_modules/pnpm/install.js`, or run turbo
  through npx: `npx turbo run <task>`.
- **Electron.** Its binary downloads from GitHub's release assets, which a cloud sandbox may
  refuse. Nothing in `pnpm verify` or `pnpm build` runs it; `pnpm dev:desktop`,
  `pnpm e2e desktop-shell`, a pack and a release need it.

Headless auth: trade the seeded login for a session cookie for a browser agent or curl.

```sh
curl -s -i -X POST localhost:3000/api/auth/sign-in/email-otp \
  -H 'content-type: application/json' -H 'origin: http://localhost:3000' \
  -d "{\"email\":\"dev@dataembed.local\",\"otp\":\"$(pnpm sign-in-code)\"}" | grep -i set-cookie
```

## Seeded login

```
dev@dataembed.local
```

There are no passwords: sign-in is a 6-digit code emailed to the address (`emailOTP`), which makes
the account when it has none. `pnpm sign-in-code [email]` mints one straight into the database
without an inbox (development also logs the emailed one). The sign-in page is `/auth/login` and
sign-up `/auth/register`; there is no `/sign-in` or `/login`.

`pnpm db:seed` (`packages/service/src/seed.ts`) lets the address in from the waitlist and signs it
in by code, so the sign-up hook makes its workspace as it makes anyone's, then gives that workspace the
Power projects demo (projects, developers and monthly reports). Locally, sign-up is open while `OPERATOR_EMAILS` is unset.
With it set, sign in as an operator (the code verifies the address) and approve
people on `/operator`, or invite them from Settings → Members.

A workspace's pages sit below its slug (`/<slug>/objects/companies`); `/workspaces` opens the
last one used. An oRPC call is `POST /api/orpc/<namespace>/<procedure>` with the cookie, an
`origin` header and a `{"json": …}` body whose input names the workspace (`"workspace":"<slug>"`).
External agents use `/mcp` over OAuth or with a workspace API key
(`Authorization: Bearer de_…`, made at `/<slug>/settings/ai`): scopes are `read`, `write` (a new
key's default) and `admin`, each including the one before.

## The agent

Every AI job (a copilot thread, an AI fill, finding records on the web, building a plugin) is a
session of one eve agent, `apps/web/agent`, which the app serves at `/eve/v1` and reaches only
through `packages/service/src/agent/platform.ts`. To run it for real, the owner:

1. **Connects the AI Gateway.** On Vercel the deployment's OIDC token reaches it; anywhere else,
   `AI_GATEWAY_API_KEY`. Each workspace's admins pick its model in Settings → AI & agents (the
   default is Claude Opus 5.5).
2. **Runs the cron.** `GET /api/cron/agent-sweep` with `Authorization: Bearer $CRON_SECRET`, every
   15 minutes on Vercel (`apps/web/vercel.json`); locally, `curl` it.

A deployed agent's sandbox is a Vercel Sandbox; locally it is Docker when a daemon runs, else
just-bash under `next dev`. Then `pnpm agent:smoke` runs one thread: a read through the agent's
tools, a rename held as an approval, the owner's approve, the rename stored.

## Platform matrix

| Surface                            | Dev command                | Agent-verifiable at runtime?                                   |
| ---------------------------------- | -------------------------- | -------------------------------------------------------------- |
| Web (Next.js, :3000)               | `pnpm dev:web`             | **Yes** — `pnpm e2e <flow>`                                    |
| MCP + OpenAPI (`/mcp`, `/api/v1`)  | runs inside `pnpm dev:web` | **Yes** — any MCP client, or `curl` with an API key            |
| AI (eve, AI Gateway)               | runs inside `pnpm dev:web` | On the mock model only; for real, the owner's smoke run        |
| Mac app (Electron, `apps/desktop`) | `pnpm dev:desktop`         | **Partly** — `pnpm e2e desktop-shell`; the rest is unit-tested |

`pnpm dev:desktop` starts the web app and opens the window on it, at `http://localhost:$PORT`
(3000 when unset), signed in apart from any browser. It waits for that port. Updates are off under
it. A release happens only when the owner asks ([desktop-release.md](./desktop-release.md)).

## Commands

```bash
pnpm bootstrap        # first run: .env, local Postgres, schema, seeded dev user (re-runnable)
pnpm dev              # start everything but the Mac app (pnpm dev:desktop opens it)
pnpm dev:web          # web only
pnpm dev:desktop      # the Mac app's window, and the web app it opens
pnpm build            # build all (the Mac app: electron-vite build, nothing signed or packed)
pnpm verify           # typecheck · lint · format · knip · test (the gate)
pnpm e2e <flow>     # drive a feature on the running app; evidence in .evidence/ (--list, --all)
pnpm ci:local         # CI's two jobs here, on a worktree of HEAD and throwaway databases
pnpm deploy:check     # after a push to main: waits for Vercel, then probes production
pnpm lint             # oxlint (ultracite presets + landmines, every rule an error)
pnpm lint --type-check # the same plus type errors: the quick check while editing; run typecheck once on a fresh clone first
pnpm typecheck        # tsrs (apps/web generates Next's route types first: next typegen)
pnpm test             # node:test; database suites run on TEST_POSTGRES_URL (.env.database) and
                      # skip without it; in CI they fail instead
pnpm format           # oxfmt --check (format:fix writes)
pnpm knip             # exports, files and dependencies nothing uses
pnpm agent:smoke      # one real agent thread (owner only: real tokens, never CI or an agent)
pnpm release          # sign, notarize and publish a Mac release to GitHub (only when the owner asks; --check any time)

# DB (local: db:start writes POSTGRES_URL and TEST_POSTGRES_URL into .env.database)
pnpm db:start         # local Supabase as a native process (no Docker); db:stop keeps the data
pnpm db:reset         # rebuild it empty, push, seed
pnpm db:push          # push Drizzle schema to the dev database and the test one
pnpm db:seed          # the dev user (dev@dataembed.local) and its Power projects demo
pnpm sign-in-code     # a fresh sign-in code for dev@dataembed.local (or the email given)
pnpm db:studio        # drizzle studio
pnpm db:push-remote   # push prod's missing additions (from .env.production.local); --dry-run plans,
                      # --unguarded pushes drops and changes too — the owner's, from a terminal

# UI: add a shadcn component (base-vega, Base UI); never let it overwrite a file we changed
# (button.tsx adds `loading`, input-group.tsx focuses a textarea too)
cd packages/ui && pnpm dlx shadcn@latest add <name>
```

`pnpm db:push` is destructive on a dirty database. On a database that holds an older schema it
asks before it drops a table or when a CHECK took a new name; without a terminal it stops and
prints the `--hints` to pass (`pnpm -F db with-env drizzle-kit push --hints '<json>'`), or
`pnpm db:reset` rebuilds the local database from nothing. It runs one statement at a time, in no
transaction, and warns of none of this: an enum that lost a value fails halfway, its column left
as text, while a row still holds that value. Rewrite those rows first, right before the push. It
can't change an enum at all while a partial index names its values (`activity_uncleared_index` does):
change the type in SQL, the index dropped and made again around it, in one transaction. The
test database never asks: when drizzle-kit has a question about its old schema, `pnpm db:push`
drops it and pushes the schema to an empty one.

## Env

Uses `.env.database` then `.env` at root (`dotenv -e ../../.env.database -e ../../.env`).
`.env.example` names every key and what it turns on. `packages/service/src/env.ts` parses that
package's keys once; every key is optional or defaulted, so a missing one disables a feature
instead of crashing boot. A key added there also goes in `turbo.json` `globalEnv` (only it lets a
key set in the real environment through to a task and into its cache hash) and in `.env.example`:
`env.test.ts` holds all three to the same keys. The keys the platform sets (`NODE_ENV`, `VERCEL`
and its URLs, `VERCEL_AUTOMATION_BYPASS_SECRET`) are parsed there too and listed in
`globalPassThroughEnv`. Nothing else in the package reads `process.env`; a blank value reads as
unset. Code a test must run under another environment takes it as an argument that defaults to
`env` (`resolveHost`'s `deployment`, `deploymentAgentPlatform`).

Required: `POSTGRES_URL` (PostgreSQL 15+), `BETTER_AUTH_SECRET`; `BETTER_AUTH_URL` when serving
from any origin other than `localhost:$PORT` or Vercel (else sign-up fails with `INVALID_ORIGIN`).
Crons are declared in `apps/web/vercel.json` (the Vercel project's root directory is `apps/web`).

The sign-up gate is `auth/sign-up-gate.ts`, in better-auth's `user.create.before`, comparing by
`lower(email)`: operators, approved waitlist addresses and pending invitations get in; anyone else
gets `SIGN_UP_NOT_APPROVED` (Claude's lands on `/auth/register?error=`). Operators act through
`waitlist.*` and on `/operator` only once verified (`auth/operators.ts`); a test that needs the
gate imports `testing/invite-only-env` first.
