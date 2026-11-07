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
sent. Self-hosting works too: build the copilot with `pnpm -F @repo/web build:eve` as well as
`pnpm build`, run `pnpm -F @repo/web start:eve` beside `pnpm -F @repo/web start` (`next start`
doesn't start the copilot by itself), set `BETTER_AUTH_URL` to the origin you serve the app from,
or sign-up fails with `INVALID_ORIGIN`, and behind a proxy set `AUTH_CLIENT_IP_HEADER` or
`AUTH_TRUSTED_PROXIES` so the sign-in rate limits see real client addresses.

## License

MIT License - see [LICENSE](LICENSE) file for details.
