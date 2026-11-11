# Dataembed

> A CRM is a view on a database. Dataembed is that view: your Postgres, an AI that can do anything
> you can, and a UI you rearrange by asking.

Dataembed is a hosted, AI-native CRM built in three layers:

1. **A database client.** Connect your Postgres and every table is browsable, editable and
   queryable, as in a desktop SQL client.
2. **An AI built in.** One agent works across the app, and anything a person can do, it can do too.
   External agents get the same tools over MCP.
3. **A view layer you shape.** Tables, boards, record pages, the sidebar and plugins are config
   that you (or the agent, when you ask it) change live, for yourself or for everyone.

**Status:** this is the spec [#48](https://github.com/kyh/dataembed/pull/48) builds, as a hard cutover
from the old websets product. All of it is built except a hosted sample server: the sample database
runs locally for now.

## What we're building

### 1. Database client

- **Your Postgres is the source of truth.** Every value is a real column in the connected
  database. Dataembed stores only config (views, layouts, plugins, settings) and an activity log,
  never a copy of your rows.
- **Postgres only.** Connect any database reachable over the internet, with verified TLS.
  Data sources are read-write by default; schema changes need their own grant.
- **A sample database** for anyone who hasn't connected one: each workspace gets its own schema
  and role on the sample server, seeded with a sales sample.
- **Every table is browsable on connect.** Admins hide tables instead of importing them.
- **Edit like a database client:** inline cell edits, a foreign-key side panel that stacks related
  records, CSV/JSON export, CSV import with mapping and a dry run.
- **Query it:** a read-only SQL console, typed aggregates (count, sum, group by), and charts and
  metrics built on them.
- **Change the schema** with typed operations (add a column, create a table): an SQL preview, then
  approval.
- **An activity log** of writes made through dataembed (who, what, before and after), for data and
  the config people shape (views, layouts, plugins, fields and objects). It powers the activity feed
  and one-click undo. It's best effort, not exactly-once.

### 2. AI

- **One agent runs every AI job** on [Claude Managed Agents](https://platform.claude.com): the
  side-panel copilot, AI fill over a column, web-search imports, and building plugins. It runs on
  Claude Opus 5.5 with our MCP tools, web search and fetch, and a sandbox for code.
- **Parity by construction.** The agent reaches dataembed only through `/api/mcp`, the same tools
  external agents (Claude Code, Cursor, claude.ai) use, built from the API contract. The copilot
  is just one more MCP client, with a short-lived token scoped to its person and workspace.
- **Undo first, approve what can't be undone.** Reversible writes (record edits, view, layout and
  plugin changes) run at once and show Undo. Irreversible ones (deletes, schema changes,
  credentials, team, workspace) wait as pending approvals in dataembed, the same for every agent.
- **Scopes:** read, write and admin, for API keys and OAuth apps alike.

### 3. Views and plugins

- **Layers, not forks.** Every view and page layout has an Everyone layer and a Just-me layer.
  Your tweaks (column widths, hidden fields, sort, filter, sections) save to Just-me; "Save for
  everyone" promotes them. The UI shows which layer a value comes from, and resets to it.
- **Ask to change it.** Prompt the agent to change a view or add or update a plugin, and the change
  applies live to your Just-me layer. Undo it from the activity log.
- **Plugins all the way down.** The core ships as plugins on the same API. Plugins built inside
  dataembed are a UI spec, rendered with dataembed's own components, with a sandboxed iframe as
  the escape hatch. They have no server code of their own.

### Access

- Hosted only, on Vercel. Sign-up is invite-only: join the waitlist and wait for approval.
  Teammates invited into a workspace get in directly.
- Workspaces are better-auth organizations, addressed by slug (`/<workspace>`).

## Quick Start

```bash
git clone https://github.com/kyh/dataembed.git
cd dataembed
pnpm install
pnpm bootstrap   # .env, a local Postgres, the schema, the seeded dev user
pnpm dev:web     # http://localhost:3000
```

Sign in as `dev@dataembed.local` / `password123`. `pnpm bootstrap` is safe to re-run: it writes
`.env` with a fresh `BETTER_AUTH_SECRET`, then `pnpm db:start` runs local Supabase as a native
process (no Docker; macOS 14+ on Apple silicon or Linux with glibc 2.35+), with a second database
for the sample, and writes both URLs into `.env.local`. Elsewhere, point `POSTGRES_URL` at a
Postgres 15+ of your own and run `pnpm db:push && pnpm db:seed`. Locally, sign-up is open while
`OPERATOR_EMAILS` is unset. [`.env.example`](.env.example) lists every key; [AGENTS.md](AGENTS.md)
is the guide for coding agents.

## Deployment

Hosted only, on Vercel: one project whose root directory is `apps/web`. Set:

- `POSTGRES_URL` (and `POSTGRES_URL_NON_POOLING` behind a pooler) and `BETTER_AUTH_SECRET`.
- `DATA_ENCRYPTION_KEY` (32 random bytes, base64) from the first deploy, so stored credentials
  survive an auth-secret rotation.
- `RESEND_API_KEY` and `EMAIL_FROM` (an address on a domain verified with Resend), so password
  resets, invitations and verification links reach people. Without a key production sends no
  email: invitations and let-ins answer with their links, password reset is off, and operators
  can't verify their address.

### The waitlist

Sign-up on Vercel is invite-only. People join the waitlist from the landing page; the operators in
`OPERATOR_EMAILS` (comma-separated) sign up, verify their address and let them in at `/operator`.
Teammates invited into a workspace get in directly. With no operator listed, only invitations get
in.

### The agent

Every AI job runs on one agent on [Claude Managed Agents](https://platform.claude.com), defined in
`agents/dataembed/`. Without its three keys AI is off, and the rest of the app works.

1. `pnpm agents:plan`, then `pnpm agents:apply` (`ant apply`, never with `--force` or `--prune`).
   Set `ANTHROPIC_API_KEY`, and the agent's and environment's ids as `ANTHROPIC_AGENT_ID` and
   `ANTHROPIC_ENVIRONMENT_ID`.
2. Register a webhook for agent session events at `<origin>/api/agent/webhook`, its signing key as
   `ANTHROPIC_WEBHOOK_SIGNING_KEY`.
3. Sessions reach the app's MCP server at `<origin>/api/mcp` from Anthropic's side. Set
   `AGENT_MCP_ORIGIN` when the app's own origin isn't reachable from there (a protected preview).
4. Set `CRON_SECRET`: Vercel Cron sends it to the routes in `apps/web/vercel.json`, the agent cron
   every 15 minutes (a Pro plan) and the daily activity prune.

### The sample database

Local only for now: `pnpm db:start` makes it. Leave `SAMPLE_DATABASE_URL` unset in production;
workspaces there connect their own Postgres.

### The production schema

A deploy doesn't touch the database. A person pushes the schema with `pnpm db:push-remote`, never
an agent or CI: it reads `POSTGRES_URL` (or `POSTGRES_URL_NON_POOLING`) from
`.env.production.local` and brings that database to the schema in the code. There are no
migrations: onto an older schema the push is destructive. Read the plan first with
`pnpm db:push-remote --explain`, which runs nothing.

## License

MIT License - see [LICENSE](LICENSE) file for details.
