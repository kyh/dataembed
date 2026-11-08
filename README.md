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

**Status:** this is the spec [#48](https://github.com/kyh/dataembed/pull/48) builds toward, as a hard
cutover from the old websets product. Parts below are still being built.

## What we're building

### 1. Database client

- **Your Postgres is the source of truth.** Every value is a real column in the connected
  database. Dataembed stores only config (views, layouts, plugins, settings) and an activity log,
  never a copy of your rows.
- **Postgres only.** Connect any database reachable over the internet, with verified TLS.
  Connections are read-write by default; schema changes need their own grant.
- **A sample database** for anyone who hasn't connected one: a single Supabase database where each
  workspace gets its own schema and role, seeded with a sales sample and reset daily.
- **Every table is browsable on connect.** Admins hide tables instead of importing them.
- **Edit like a database client:** inline cell edits, a foreign-key side panel that stacks related
  records, CSV/JSON export, CSV import with mapping and a dry run.
- **Query it:** a read-only SQL console, typed aggregates (count, sum, group by), and charts and
  metrics built on them.
- **Change the schema** with typed operations (add a column, create a table): an SQL preview, then
  approval.
- **An activity log** of writes made through dataembed (who, what, before and after), for data and
  config alike. It powers the activity feed and one-click undo. It's best effort, not exactly-once.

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

cp .env.example .env
# set POSTGRES_URL (PostgreSQL 15+) and BETTER_AUTH_SECRET

pnpm db:push   # create tables
pnpm dev       # start the app
```

Sign up at http://localhost:3000/auth/register. Full reference: [AGENTS.md](AGENTS.md#environment).

## Deployment

Deploys to Vercel as a single project. Set `DATA_ENCRYPTION_KEY` (32 random bytes, base64) from the
first deploy, so stored credentials survive an auth-secret rotation, and `RESEND_API_KEY` plus
`EMAIL_FROM` (an address on a domain verified with Resend) so email reaches people.

### The production schema

A deploy doesn't touch the database. A person pushes the schema with `pnpm db:push-remote`, never
an agent or CI: it reads `POSTGRES_URL` (or `POSTGRES_URL_NON_POOLING`) from
`.env.production.local` and brings that database to the schema in the code. There are no
migrations: onto an older schema the push is destructive. Read the plan first with
`pnpm db:push-remote --explain`, which runs nothing.

## License

MIT License - see [LICENSE](LICENSE) file for details.
