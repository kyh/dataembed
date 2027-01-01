# Dataembed

> Tailored software. Connect your data and generate an app that fits the way you work.

Dataembed is a hosted, AI-native app on your own Postgres, built in three layers:

1. **A database client.** Connect your Postgres and every table is browsable, editable and
   queryable, as in a desktop SQL client.
2. **An AI built in.** One agent works across the app, and anything a person can do, it can do too.
   External agents get the same tools over MCP.
3. **A view layer you shape.** Tables, boards, record pages, the sidebar and plugins are config
   that you (or the agent, when you ask it) change live, for yourself or for everyone.

**Status:** everything under [What we're building](#what-were-building) is built. The end of
[The idea](#the-idea) is where it's heading.

## The idea

Most software asks you to work the way its maker imagined. Having an AI write your own instead
removes that, and brings back everything the maker did for you: you start from a blank page, you
own whatever comes out, and being able to make software doesn't tell you what is worth making.
Dataembed sits between the two.

- **We design the pieces.** Objects, fields, views, sections, a catalog of components, actions,
  automations and themes are a small vocabulary, each designed with care and improved over time.
  When one gets better, so does what people have already built with it.
- **You compose them,** by hand or by asking the copilot, into an app that may make sense for you
  and nobody else. What you make is config rather than a codebase, so there is no language to
  learn and little to look after, and how you shape it stays yours until an admin saves it for
  everyone.
- **You don't start from nothing.** Every table works on connect, and templates show a finished
  way to work that you can take apart.
- **The data is the common ground.** Two people's apps can look nothing alike and still agree,
  because both read and write the same rows in the same Postgres, under the same permissions and
  the same activity log, and so does every agent.

**Where it's heading, not built:** the more personal software gets, the more it matters that
pieces made separately can understand each other. Inside a workspace the shared database does that.
Between teams, each with its own schema and its own words for things, nothing does yet. Slots,
which let a template land on tables it has never seen, and MCP, which lets an outside agent work
here, are first steps. How two workspaces would work together is an open question.

## What we're building

### 1. Database client

- **Your Postgres is the source of truth.** Every value is a real column in the connected
  database. Dataembed stores only config (views, layouts, plugins, settings) and an activity log,
  never a copy of your rows.
- **Postgres only.** Connect any database reachable over the internet, with verified TLS, or one
  that only a computer of yours reaches, through the Mac app or `pnpm bridge` running there.
  Data sources are read-write by default, read-only on request. Dataembed queries and writes
  rows; it never runs DDL: the schema is yours to change with your own tools, and a sync picks it up.
- **Demo databases** for anyone who hasn't connected one, all real public data: power plants, city
  requests, food recalls, startup grants, rocket launches or economies, each in a schema and role
  of the workspace's own on the demo server, set up with its template.
- **Every table is browsable on connect.** Anyone hides the tables they don't need, instead of
  picking which to import.
- **Edit like a database client:** inline cell edits, a record sheet that opens a linked record
  over the page and stacks as you follow references, CSV/JSON export, CSV import with mapping and a
  dry run.
- **Query it:** a SQL console that only reads, typed
  aggregates (count, sum, group by), and charts and metrics built on them.
- **An activity log** of writes made through dataembed (who, what, before and after), for data and
  the config people shape (views, layouts, plugins, fields and objects). It powers the activity feed
  and one-click undo. It's best effort, not exactly-once.

### 2. AI

- **One agent runs every AI job** on [eve](https://github.com/vercel/eve), served by the app: the
  copilot in the side panel, AI fill over a column, finding records on the web, and building
  plugins. Its model is any the [Vercel AI Gateway](https://vercel.com/ai-gateway) serves (Claude
  Opus 5.5 unless a workspace's admins pick another), with our tools, fetch, the model's own web
  search, and a sandbox for code.
- **Parity by construction.** The agent reaches dataembed only through the tools external agents
  (Claude Code, Cursor, claude.ai) use over `/mcp`, built from the API contract and run in
  process as its person, in its workspace.
- **Undo first, approve what can't be undone.** Reversible writes (record edits, view, layout and
  plugin changes) run at once and show Undo. Irreversible ones (deletes,
  credentials, members, the workspace) wait as pending approvals in dataembed, the same for every
  agent.
- **Scopes:** read, write and admin, for API keys and connected apps alike.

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
- In a browser, or in the [Mac app](https://www.dataembed.com/download/mac), which also connects
  databases that only that Mac reaches.
- A workspace is addressed by its slug (`/<workspace>`); its people are members with a role.

## Quick Start

```bash
git clone https://github.com/kyh/dataembed.git
cd dataembed
pnpm install
pnpm bootstrap   # .env, a local Postgres, the schema, the seeded dev user
pnpm dev:web     # http://localhost:3000
```

Sign in as `dev@dataembed.local` with the code `pnpm sign-in-code` prints (development logs the
emailed one too). `pnpm bootstrap` is safe to re-run: it copies
`.env.example` to `.env` with a fresh `BETTER_AUTH_SECRET`, then `pnpm db:start` runs local
Supabase as a native process (no Docker; macOS 14+ on Apple silicon or Linux with glibc 2.35+),
with a database for the tests and one for the demos, and writes their URLs into `.env.database`. Elsewhere, point `POSTGRES_URL` at a
Postgres 15+ of your own and run `pnpm db:push && pnpm db:seed`. Locally, sign-up is open while
`OPERATOR_EMAILS` is unset. [`.env.example`](.env.example) lists every key; [AGENTS.md](AGENTS.md)
is the guide for whoever changes the code, and [docs/internals](docs/internals/overview.md) the
architecture behind it.

## Deployment

Hosted only, on Vercel: one project whose root directory is `apps/web`. Set:

- `POSTGRES_URL` (and `POSTGRES_URL_NON_POOLING` behind a pooler) and `BETTER_AUTH_SECRET`.
- `DATA_ENCRYPTION_KEY` (32 random bytes, base64) from the first deploy, so stored credentials
  survive an auth-secret rotation.
- `RESEND_API_KEY` and `EMAIL_FROM` (an address on a domain verified with Resend), so sign-in codes
  and invitations reach people. Sign-in by email is a 6-digit code, never a password, and the code
  proves the address. Without a key production sends no email: a code is refused, so people sign in
  with Claude only, where that is set up, and invitations and let-ins answer with their links.

### The waitlist

Sign-up on Vercel is invite-only. People join the waitlist from the landing page or `/waitlist`;
the operators in `OPERATOR_EMAILS` (comma-separated) sign up, verify their address and let them in
at `/operator`. Teammates invited into a workspace get in directly. With no operator listed, only
invitations get in.

### The agent

Every AI job runs on one agent, `apps/web/agent`, that the app serves itself. Without the AI
Gateway AI is off, and the rest of the app works.

1. Enable the [AI Gateway](https://vercel.com/ai-gateway) on the Vercel project: the deployment's
   OIDC token reaches it. Anywhere else, set `AI_GATEWAY_API_KEY`.
2. Set `CRON_SECRET`: Vercel Cron sends it to the routes in `apps/web/vercel.json`, the agent cron
   every 15 minutes (a Pro plan) and the daily activity prune.

Each session gets a [Vercel Sandbox](https://vercel.com/docs/vercel-sandbox) once deployed.

### The demo databases

Each demo is a schema and a login role in our own database (`POSTGRES_URL`), so there is nothing
to set. The app's login needs `CREATEROLE` and to own `public` and the database: the first build
revokes what `PUBLIC` may do in them, so a demo's role reads only its own schema.

Their records are snapshots of public data, checked in at `plugins/demos/src/<id>/data.json`. To
fetch them again, all or by id:

```sh
pnpm --filter @repo/plugin-demos refresh
pnpm --filter @repo/plugin-demos refresh food-recalls
```

A refresh changes only those files. A page's dates come from its records: `template.json` names them
as `{{words}}`, and `snapshot-words.ts` works them out. A source that suddenly gives less than half
the rows stops the refresh. Read the diff before you commit it. A demo already in a workspace keeps
the records it was built with.

The records keep their publishers' terms, not this repository's license:

| Demo            | Source                                                           | Terms                         |
| --------------- | ---------------------------------------------------------------- | ----------------------------- |
| Power projects  | U.S. EIA, Form EIA-860M, compiled by PUDL (Catalyst Cooperative) | Public domain; PUDL CC BY 4.0 |
| City requests   | NYC Open Data, 311 Service Requests                              | NYC Open Data terms of use    |
| Food recalls    | openFDA, food enforcement reports                                | CC0                           |
| Startup funding | U.S. National Science Foundation, award search                   | U.S. government data          |
| Space launches  | Jonathan McDowell, General Catalog of Artificial Space Objects   | CC BY 4.0                     |
| World economy   | World Bank, World Development Indicators                         | CC BY 4.0                     |

### The production schema

A deploy doesn't touch the database. `pnpm db:push-remote` brings production's schema to the code's,
before the deploy that needs it: it reads `POSTGRES_URL` (or `POSTGRES_URL_NON_POOLING`) from
`.env.production.local` and pushes only additions, so an agent may run it. A drop, a rename or a
changed column it refuses, for the owner's `pnpm db:push-remote --unguarded`, which pushes only
from a terminal, never an agent's shell or CI. There are no migrations: onto an older schema an
unguarded push is destructive. Read its plan first with `--unguarded --dry-run`, which runs
nothing.

## License

MIT License - see [LICENSE](LICENSE) file for details.
