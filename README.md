# Dataembed

> The CRM you can rebuild — your data, your agent, your plugins.

Dataembed is an open source, AI-native CRM in the spirit of Attio and Salesforce, where every part
is customizable:

- **Your data.** Records live in Postgres. Start on the built-in workspace database, or connect
  your own: dataembed introspects it, turns tables into objects and foreign keys into
  relationships, and never copies your rows. Connections are read-only by default.
- **Your schema.** Objects, fields (text, numbers, currency, selects, relations, …) and saved views
  with filters and sorts — all editable from the UI or the API.
- **Your agent — or ours.** A built-in copilot works across your records with approval for
  writes. It runs on the deployment's AI Gateway key, or on a workspace's own Anthropic or OpenAI
  key; or connect your own agent (Claude Code, Cursor, anything that speaks MCP) to `/api/mcp`
  by signing in (OAuth) or with a workspace API key.
- **Your features.** Plugins add field types, actions, background jobs and copilot instructions on
  the same API core uses. On by default: **AI fields** (AI columns with evidence and sources),
  **Web search** (find new records from the web across Exa, Parallel, Firecrawl and the AI
  Gateway), **Board views**, the **Copilot** and **Copilot instructions**.

See [ARCHITECTURE.md](ARCHITECTURE.md) for how it fits together.

## Quick Start

```bash
git clone https://github.com/kyh/dataembed.git
cd dataembed
pnpm install

cp .env.example .env
# set POSTGRES_URL (PostgreSQL 15+) and BETTER_AUTH_SECRET; optionally AI_GATEWAY_API_KEY

pnpm db:push   # create tables
pnpm dev       # app + copilot on one dev server
```

Sign up at http://localhost:3000/auth/register. You land in your workspace, at its own address
(`/<workspace>`), with People, Companies and Deals ready. Connect a database at **Settings → Data
sources**, turn plugins on or off at **Settings → Plugins**, and set up models, API keys and MCP at
**Settings → AI & agents**. Full reference: [AGENTS.md](AGENTS.md#environment).

## Deployment

Deploys to Vercel as a single project — the eve copilot ships as a private service alongside the
Next.js app. Set `DATA_ENCRYPTION_KEY` (32 random bytes, base64) from the first deploy, so stored
credentials survive an auth-secret rotation, and `RESEND_API_KEY` so password-reset email can be
sent. Set `EMAIL_FROM` too, to an address on a domain you verified with Resend: the default sender
only delivers to the Resend account's own address, so a verified domain is required to reach
anyone else, and a send that fails is only logged.

### The production schema

A deploy doesn't touch the database. A person pushes the schema with `pnpm db:push-remote`, never
an agent or CI: it reads `POSTGRES_URL` (or `POSTGRES_URL_NON_POOLING`) from
`.env.production.local` and brings that database to the schema in the code. There are no
migrations: onto an older schema the push is destructive, dropping what the code no longer has. The
push has to land with the deploy, as the code and the schema must match.

Read the plan first, from a terminal: `pnpm db:push-remote --explain` runs nothing.

- **It asks rename or create** wherever the code has a table the database lacks while the database
  has one the code lacks, with or without data, and likewise for two columns of one table: that is
  an older schema after a rename. Answering create drops the old one and what it holds.
- **It prints every statement, then warns of data loss:** a dropped table that has rows, a dropped
  column of a table that has rows. An empty table, a column of an empty table and a changed column
  type get no warning, so read the SQL, not only the warnings.

`pnpm db:push-remote` then asks the rename questions again and, where it would warn, offers
"No, abort" or "Yes, I want to execute all statements", without listing the statements. Otherwise
it applies at once.

Without a terminal neither command asks. Any of those questions stops it at `missing_hints` with a
non-zero exit and nothing applied, naming the `--hints` that answer it. With none open, `--explain`
prints the SQL and the push applies it.

### Self-hosting

Two processes run the app: `next start` doesn't start the copilot by itself.

```bash
pnpm build
pnpm -F @repo/web build:eve
pnpm -F @repo/web start      # the app
pnpm -F @repo/web start:eve  # the copilot, beside it
```

Set `BETTER_AUTH_URL` to the origin you serve the app from, or sign-up fails with
`INVALID_ORIGIN`, and behind a proxy set `AUTH_CLIENT_IP_HEADER` or `AUTH_TRUSTED_PROXIES` so the
sign-in rate limits see real client addresses.

`build:eve` also prepares a sandbox template, which wants Docker. Without it, on Apple Silicon or
Linux with KVM, the build stops at `failed to initialize sandbox template "root"`: run
`pnpm -F @repo/web build:eve --skip-sandbox-prewarm` instead. That output is safe to deploy, since
the copilot has no shell or file tools and the panel never makes it open a sandbox
([why](AGENTS.md#environment), under "`build:eve` without Docker").

### Running under a supervisor

Run both processes under a supervisor: nothing else restarts them.

- **Restart always.** When eve's server dies, the `pnpm` above it exits 1, so a restart policy
  sees it. Meanwhile the app keeps serving and only the copilot is down.
- **Stop the whole process group.** `pnpm` doesn't pass signals on: SIGTERM to the pid the
  supervisor started leaves `dotenv` and the server running, still holding the port. Signal the
  group (`kill -TERM -- -<pgid>`); systemd's `KillMode=control-group` does.
- **Probe `/eve/v1/health`.** On the app's origin it answers 200 with eve up and 500 with eve down;
  on eve's own port (`127.0.0.1:4274`) it answers for eve alone. A supervisor sees an exit, not a
  hung process, so point your monitor at it as well.
- **Keep `apps/web/.eve/.workflow-data` on persistent storage.** It holds the copilot's
  conversations and running turns. With it a restart keeps settled conversations, which read back,
  and approvals still waiting, which can be approved. Without it they open empty, and a message
  sent there comes back `Not sent`. A release into a new directory, a replaced container and
  `pnpm -F @repo/web clean` all lose it.
- **A running turn waits out a restart.** Stopped or killed mid-turn, eve holds that turn until the
  step's lease ends, 860 seconds after the step began (`WORKFLOW_INLINE_OWNERSHIP_LEASE_SECONDS`),
  or until eve starts, if it stayed down longer. Meanwhile the panel shows Thinking, and a message
  in that conversation waits behind the turn. Then eve re-runs the step and the turn finishes, so
  an approved write lands some 14 minutes after its approval. Leave such a turn alone: redo the
  write in a new conversation and the late one lands on top of it. eve re-runs the whole step, so a
  write that had already gone through runs twice.

A sample systemd unit for the copilot, for a checkout at `/srv/dataembed` with `.env` in it, which
both scripts read, and `pnpm` on the unit's `PATH`. `ExecStartPost` holds the unit as starting
until eve answers. The app's unit is the same with `start` for `start:eve` and no `ExecStartPost`.

```ini
# /etc/systemd/system/dataembed-eve.service
[Unit]
Description=dataembed copilot (eve)
Wants=network-online.target
After=network-online.target

[Service]
User=dataembed
WorkingDirectory=/srv/dataembed
ExecStart=/usr/bin/env pnpm -F @repo/web start:eve
ExecStartPost=/bin/sh -c 'until curl -fsS http://127.0.0.1:4274/eve/v1/health; do sleep 1; done'
Restart=always
RestartSec=5
KillMode=control-group

[Install]
WantedBy=multi-user.target
```

## License

MIT License - see [LICENSE](LICENSE) file for details.
