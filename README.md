# Dataembed

> Search the web like a database

Dataembed is an open source alternative to [Exa Websets](https://exa.ai/websets): describe what you're looking for in plain English and get back a table of real web entities — each row verified against your criteria (with evidence quotes) and enriched with extracted data columns.

## How it works

A durable agent built on [eve](https://eve.dev) (Vercel's agent framework) runs the build:

1. **Plan** — your query becomes 3–6 diverse search queries, verifiable yes/no criteria, and enrichment columns.
2. **Search** — each query fans out across every configured provider: search-grounded models via the Vercel AI Gateway (always on), plus Exa, Parallel, and Firecrawl when their API keys are set. Ranked lists merge via reciprocal rank fusion and dedupe by URL with per-provider provenance.
3. **Verify + extract** — each candidate page is fetched, checked against every criterion (verdict + verbatim evidence quote), and mined for enrichment values.
4. **Stream** — rows land in Postgres as they complete and stream into a live results table. Runs are durable: refreshes, crashes, and timeouts resume from checkpoints.

Add a criterion or column later and only the missing cells get verified. Export any webset as CSV or JSON.

## Quick Start

```bash
git clone https://github.com/kyh/dataembed.git
cd dataembed
pnpm install

cp .env.example .env
# set POSTGRES_URL (any Postgres), BETTER_AUTH_SECRET, AI_GATEWAY_API_KEY

pnpm db:push   # create tables
pnpm dev       # app + eve agent on one dev server
```

Anonymous sessions are capped (3 queries / 10 results, 3 sessions per hour per IP); signed-in users get higher caps. See `.env.example` for optional extras: search provider keys (`EXA_API_KEY`, `PARALLEL_API_KEY`, `FIRECRAWL_API_KEY`), model overrides, cap tuning, GitHub OAuth (`GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET`), and password-reset email via Resend (`RESEND_API_KEY`, `EMAIL_FROM`). Full reference: [/docs/self-hosting](apps/web/content/docs/self-hosting.mdx).

## Deployment

Deploys to Vercel as a single project — the eve agent ships as a private service alongside the Next.js app with zero extra configuration, durable via Vercel Workflow. Self-hosting works too (Postgres-backed durability; set `EVE_CHANNEL_SECRET` for server→agent auth).

## License

MIT License - see [LICENSE](LICENSE) file for details.
