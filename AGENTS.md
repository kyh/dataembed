# AGENTS.md

**dataembed** is an AI-native CRM where everything is customizable: objects, fields and views;
the Postgres the records live in (ours, or **yours**); the agent working on them (the built-in
copilot, or **yours** over MCP); and the features, which ship as **plugins** on the same API core
uses. One Next.js app, one typed backend (oRPC · better-auth · Drizzle · Postgres) and a durable
[eve](https://www.npmjs.com/package/eve) copilot. `ARCHITECTURE.md` is the design; this file is
the tool-agnostic guide for coding agents — meant to be run, not just read. Claude also reads
`CLAUDE.md`; both point back here.

## Quickstart (headless)

There is no bootstrap script: you bring your own Postgres.

```sh
pnpm install
cp .env.example .env
# then edit .env:
#   POSTGRES_URL       → a Postgres you are already running
#   BETTER_AUTH_SECRET → openssl rand -base64 32
pnpm db:push          # push the Drizzle schema into that database
pnpm dev:web          # → http://localhost:3000
```

Liveness (no database needed — the auth pages don't touch it):

```sh
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3000/auth/login   # 200
```

Requires Node 24 and pnpm 12. There is no `db:seed`: every workspace bootstraps itself on first
load (a managed schema `ws_<id>` with People, Companies and Deals and a few sample rows).

## Fresh clone & remote sessions

Everything but `node_modules` and `.env` is committed. `.codex/environments/environment.toml`
runs `pnpm i` on clone — it does **not** provision a database, so a sandbox without Postgres can
run `pnpm verify` and `pnpm build` but not any authed or data flow. If `turbo` fails with
`Exec format error` in a small container, run tasks with `npx turbo run <task> --concurrency=1`.

## Upgrading a database

`pnpm db:push` applies the schema as it is now. On a database from before a unique index was
added, remove the rows that would break it first, or the push fails. Production is the database
most likely to predate an index: run the same clean-up there before `pnpm db:push-remote` (a
person's step; an agent never pushes to production).

- **`member_org_user_uidx`** (one membership per person and workspace): delete duplicate
  memberships, keeping each person's highest role in the workspace (a role can be a
  comma-separated list, which counts as its highest), then their oldest membership. API keys
  move to the membership that stays before the others are deleted, because a key whose
  membership row is gone is revoked for good on its next use, and an older key with no recorded
  membership is revoked when the one that stays is newer than the key (`standingOf` in
  `packages/service/src/api-keys/api-key-auth.ts`). The script is one transaction (run it with
  `psql -f`): if any statement fails, nothing changes.

  ```sql
  BEGIN;
  CREATE TEMP TABLE member_ranked ON COMMIT DROP AS
    SELECT id, organization_id, user_id, created_at, row_number() OVER (
      PARTITION BY organization_id, user_id
      ORDER BY
        CASE
          WHEN 'owner' = ANY (string_to_array(replace(role, ' ', ''), ',')) THEN 0
          WHEN 'admin' = ANY (string_to_array(replace(role, ' ', ''), ',')) THEN 1
          ELSE 2
        END,
        created_at,
        id
    ) AS n
    FROM member;
  -- A database from before api_key.creator_member_id gets it now (as db:push would add it).
  ALTER TABLE api_key ADD COLUMN IF NOT EXISTS creator_member_id text;
  -- Keys made under a membership that goes point at the one that stays.
  UPDATE api_key k SET creator_member_id = keep.id
    FROM member_ranked gone
    JOIN member_ranked keep ON keep.organization_id = gone.organization_id
      AND keep.user_id = gone.user_id AND keep.n = 1
    WHERE gone.n > 1 AND k.creator_member_id = gone.id;
  -- Older keys (no creator_member_id) of a person with duplicates are pinned to the one that
  -- stays when one of their memberships is at least as old as the key.
  UPDATE api_key k SET creator_member_id = keep.id
    FROM member_ranked keep
    WHERE k.creator_member_id IS NULL AND keep.n = 1
      AND keep.organization_id = k.organization_id AND keep.user_id = k.created_by
      AND EXISTS (SELECT 1 FROM member_ranked r
        WHERE r.organization_id = k.organization_id AND r.user_id = k.created_by AND r.n > 1)
      AND EXISTS (SELECT 1 FROM member_ranked r
        WHERE r.organization_id = k.organization_id AND r.user_id = k.created_by
          -- member.created_at holds UTC without a time zone
          AND (r.created_at AT TIME ZONE 'UTC') <= k.created_at);
  DELETE FROM member WHERE id IN (SELECT id FROM member_ranked WHERE n > 1);
  COMMIT;
  ```

- **`record_write_seq`, `record_event.seq` / `write_id` / `floor_seq`, `record_value.write_seq` /
  `floor_seq`** (record writes are ordered by a sequence, see
  `packages/service/src/crm/bookkeeping.ts`): run steps 1 and 2 before the push, step 3 once no
  instance runs the old code. Step 1 (about 50 ms; it gives up after 5 s waiting behind a long
  transaction on `record_event`: run it again) creates the sequence, adds `seq` without a default
  (`record_event` isn't rewritten) and a trigger that numbers events inserted without a `seq`, so
  instances still running the old code keep writing through the upgrade and the deploy. Step 2
  numbers the existing events in the order the timeline showed them (`created_at`, then `id`;
  their order on disk is not that) below every new one, with negative numbers: nothing is
  `setval`, so no `seq` is ever handed out twice. It takes row locks only (about 20 s per million
  events, while reads and new events go on). Both are safe to run again. The push then adds `NOT
  NULL`, the other columns (`write_id` and `floor_seq` null on existing events) and the indexes,
  holding up event inserts for a second or two per million events (reads less); it asks whether
  the three new `record_event` indexes replace the old ones: they are new. Existing overlay cells
  get `write_seq` and `floor_seq` 0: any new write replaces them, any delete removes them. A
  database role other than the sequence's owner needs
  `GRANT USAGE ON SEQUENCE public.record_write_seq TO <role>`.

  ```sql
  -- 1. One short transaction.
  BEGIN;
  SET LOCAL lock_timeout = '5s';
  CREATE SEQUENCE IF NOT EXISTS public.record_write_seq CACHE 1;
  ALTER TABLE public.record_event ADD COLUMN IF NOT EXISTS seq bigint;
  CREATE OR REPLACE FUNCTION public.record_event_fill_seq() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    NEW.seq := coalesce(NEW.seq, nextval('public.record_write_seq'));
    RETURN NEW;
  END $$;
  DROP TRIGGER IF EXISTS record_event_fill_seq ON public.record_event;
  CREATE TRIGGER record_event_fill_seq BEFORE INSERT ON public.record_event
    FOR EACH ROW EXECUTE FUNCTION public.record_event_fill_seq();
  COMMIT;

  -- 2. The existing events: -n … -1, oldest first.
  UPDATE public.record_event e SET seq = -numbered.n
    FROM (
      SELECT id, row_number() OVER (ORDER BY created_at DESC, id DESC) AS n
      FROM public.record_event WHERE seq IS NULL
    ) AS numbered
    WHERE e.id = numbered.id;

  -- 3. Once every instance runs the new code (it always sets seq).
  DROP TRIGGER IF EXISTS record_event_fill_seq ON public.record_event;
  DROP FUNCTION IF EXISTS public.record_event_fill_seq();
  ```

  With drizzle-kit's prompts answered up front: `pnpm db:push --force --hints '[{"type":"create","kind":"index","entity":["public","record_event","record_event_record_seq_idx"]},{"type":"create","kind":"index","entity":["public","record_event","record_event_org_seq_idx"]},{"type":"create","kind":"index","entity":["public","record_event","record_event_write_idx"]}]'`.
  A development database pushed while `record_event.seq` had a `nextval` default fails its next
  push halfway (drizzle-kit reads that default as a serial column and drops a sequence that
  doesn't exist): run `ALTER TABLE public.record_event ALTER COLUMN seq DROP DEFAULT` first, and
  answer the push's prompts for `write_id` (create) and the old `write_seq` (drop). Afterwards
  `pnpm -F db push:check` must report that a second push changes nothing (CI runs it right after
  its own push). drizzle-kit compares indexes by name, not by columns: an index whose columns
  change gets a new name, or existing databases keep the old one.

## Login

**There is no seeded user.** Register through the UI at `/auth/register`, or over HTTP:

```sh
curl -s -i -X POST localhost:3000/api/auth/sign-up/email \
  -H 'content-type: application/json' -H 'origin: http://localhost:3000' \
  -d '{"email":"dev@dataembed.local","password":"password123","name":"Dev"}' | grep -i set-cookie
```

Sign-up creates the user's workspace (a better-auth organization) through the
`user.create.after` hook; the first `workspace.get` provisions its managed data source. Hand the
returned cookie to Playwright or `curl` for authenticated checks. External agents authenticate
with workspace API keys instead (`Authorization: Bearer de_…`, created at `/settings/ai`).

A second member, without a browser (every call carries the cookie and
`-H 'content-type: application/json' -H 'origin: http://localhost:3000'`):

1. As an owner or admin, `POST /api/auth/organization/invite-member` with
   `{"email":"…","role":"member"}` (or `"admin"`). The response's `id` is the invitation id; its
   accept link is `<origin>/invite/<id>` (without `RESEND_API_KEY`, development logs the email).
2. Sign up the invitee with that address, then, with their cookie,
   `POST /api/auth/organization/accept-invitation` with `{"invitationId":"<id>"}`. That workspace
   becomes their session's active one.
3. Switch workspaces with `POST /api/auth/organization/set-active` and `{"organizationId":"…"}`.
4. Read the team through oRPC: `POST /api/orpc/workspace/list` (your workspaces, `current` marks
   the active one), `workspace/members`, `workspace/invitations` (owners and admins) and
   `workspace/invitation` (`{"id":"<id>"}`, as the invitee sees it). Each takes `{"json": …}`
   (`{"json":null}` when there is no input).

## Environment

`.env` at the repo root; every app loads it via `dotenv -e ../../.env`. See `.env.example`.

| Key                                                      | Needed for                                                                        |
| -------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `POSTGRES_URL`                                           | **Required.** Our database: metadata, overlay, and every managed workspace.       |
| `BETTER_AUTH_SECRET`                                     | **Required.** Sessions; root for derived keys (agent tokens, run engine).         |
| `BETTER_AUTH_URL`                                        | **Required** off `localhost:$PORT` and Vercel: the auth origin (see below).       |
| `DATA_ENCRYPTION_KEY`                                    | Encrypts stored credentials. Set it in production (see below).                    |
| `AI_GATEWAY_API_KEY` / `AI_DEFAULT_MODEL`                | Default model access for workspaces that don't bring their own key.               |
| `EXA_API_KEY` · `PARALLEL_API_KEY` · `FIRECRAWL_API_KEY` | Deployment-wide fallbacks for the web-search plugin's per-workspace secrets.      |
| `DATA_SOURCE_ALLOW_PRIVATE_HOSTS`                        | `true` lets data sources (only) use private/loopback hosts. Development only.     |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`              | Shows and wires the GitHub sign-in button.                                        |
| `RESEND_API_KEY` / `EMAIL_FROM`                          | Password-reset (**required in production**) and invitation email; dev logs links. |
| `EVE_ORIGIN`                                             | Only for split self-hosted topologies (eve served from another origin).           |
| `AUTH_TRUSTED_PROXIES` / `AUTH_CLIENT_IP_HEADER`         | Self-hosted behind a proxy: which client IP the sign-in rate limits key on.       |

Missing keys disable a feature rather than crashing boot — `packages/service/src/env.ts` parses the
package's environment once, with a default or `optional()` for every key. Anything added there
must also go in `turbo.json`'s `globalEnv`, or turbo's cache hash ignores it.

- **No AI key** (neither `AI_GATEWAY_API_KEY` nor a workspace BYO key): AI attributes, web search
  planning and the copilot report "AI is not configured" instead of failing silently.
- **`DATA_ENCRYPTION_KEY` unset**: the key is derived from `BETTER_AUTH_SECRET`; rotating the auth
  secret then makes stored data-source passwords, plugin secrets and BYO model keys unreadable.
- **Connecting `127.0.0.1` as a data source** needs `DATA_SOURCE_ALLOW_PRIVATE_HOSTS=true`. It
  never opens page fetches (web search, AI fields reading a website) to private hosts.
- **Serving from another origin** (a tunnel, `next start` behind a proxy, a custom domain) needs
  `BETTER_AUTH_URL` set to that origin, or sign-up returns `INVALID_ORIGIN`. Behind a proxy, also
  set `AUTH_CLIENT_IP_HEADER` (a header the proxy overwrites with the client's address, such as
  `x-real-ip`) or `AUTH_TRUSTED_PROXIES` (its addresses or CIDR ranges, comma-separated), or the
  auth rate limits key on whatever `X-Forwarded-For` a client sends (production logs a warning
  at boot). Don't expose `next start` directly: it can't tell a client's `X-Forwarded-For` from a
  proxy's. Vercel needs neither.
- **Auth rate limits** are per client IP, counted in Postgres: sign-in 10/min, sign-up 5/min,
  password-reset requests 3 per 5 min, every other `/api/auth` path 100/min (a few account and
  invitation paths are stricter; session reads aren't counted).

## Verify a change end-to-end

Static gate:

```sh
pnpm verify           # typecheck · lint · format · test
```

- **CI runs the same gate.** `.github/workflows/ci.yml` runs typecheck, lint, format, schema push,
  test and build on every PR; `pnpm verify` locally is the same minus the build.
- **Tests are `node:test` + tsx** in `packages/service`, `packages/datagrid`, `plugins/*` and
  `apps/web`. Database suites run when `TEST_POSTGRES_URL` points at a Postgres with the schema
  pushed (CI sets it) and skip otherwise; `TEST_DATASOURCE_URL` optionally points the
  external-source suites at a separate "customer" database. turbo passes both through to `test`. Never module-mock — test against a
  real Postgres.
- **Lint is a clean gate.** `oxlint.config.ts` extends the ultracite presets (`core`, `react`,
  `next`, `anti-slop`); every rule is an error. `no-await-in-loop` is the one deliberate override;
  `apps/web/agent/tools/**` keeps snake_case filenames because eve derives tool names from them.
  Prefer fixing code over `oxlint-disable`; when a rule is genuinely wrong for a line, disable that
  line with a `-- reason`.

Runtime — drive the real UI. Playwright and Chromium are available in most agent sandboxes
(`require("playwright")`, `chromium.launch()`); `agent-browser` works too where installed.
`apps/web` on :3000 is the only runtime surface:

1. Sign up (curl above), keep the cookie.
2. `/home` bootstraps the workspace; `/objects/companies` is the records grid (edit a cell,
   filter, sort, add a field, save a view); a row opens `/objects/companies/<id>`.
3. `/settings/data-sources` connects a Postgres (a local one needs
   `DATA_SOURCE_ALLOW_PRIVATE_HOSTS=true`), introspects it and imports tables as objects.
4. `/settings/plugins` enables plugins and stores their secrets; `/settings/ai` sets the model
   provider, creates API keys and shows the MCP endpoint.
5. External agents: `POST /api/mcp` (MCP over Streamable HTTP) and `/api/v1` (OpenAPI) with a
   workspace API key.

Don't stop at typecheck — open the flow and look at it.

### Social cards

`src/lib/page-metadata.ts` builds the marketing and docs pages' title, canonical, Open Graph and Twitter tags
(a page's `openGraph` replaces the root's whole object, site card included, so the builder
restates it). Docs pages get their own card from `app/og/docs/[...slug]/route.tsx`, plus
TechArticle + BreadcrumbList JSON-LD and a sitemap `lastModified` from git (on Vercel that
needs `VERCEL_DEEP_CLONE=true`, or every page reads as the shallow clone's commit). Auth and
invite pages and the signed-in app (`(app)`) are `noindex`.

## Platform matrix

| Surface                               | Dev command                | Agent-verifiable at runtime?                           |
| ------------------------------------- | -------------------------- | ------------------------------------------------------ |
| Web (Next.js, :3000)                  | `pnpm dev:web`             | **Yes** — Playwright / agent-browser                   |
| MCP + OpenAPI (`/api/mcp`, `/api/v1`) | runs inside `pnpm dev:web` | **Yes** — any MCP client or `curl` with an API key     |
| eve copilot (`apps/web/agent`)        | runs inside `pnpm dev:web` | Only with a model key (gateway or a workspace BYO key) |

## Rules that matter

- **Contract first.** `@repo/contract` declares every procedure (zod inputs, type-only outputs as
  explicit DTOs). `@repo/service` implements it; clients import only `@repo/contract`.
- **One record service.** Routers, plugins, the copilot's tools and the MCP server all read and
  write records through `packages/service/src/crm/records.ts`, so scopes, validation, the overlay
  and the activity log apply to everyone. Never query a data source directly.
- **Tenancy.** Every app table is keyed by `organization_id` with composite
  `(organization_id, id)` foreign keys between workspace tables. Read the workspace from the
  verified principal (`requireWorkspace`), never from input.
- **Plugins never import `@repo/service` or `@repo/db`.** They get capabilities through
  `PluginContext` (`@repo/plugin-sdk/server`). Core types register through the same field-type
  registry plugin types do.
- **Customer databases.** No DDL against them, ever; read-only by default; every identifier comes
  from our metadata and every value is a bound parameter (`datasource/postgres/compile*.ts`).
- **Mutations go through oRPC or the better-auth client — never Next Server Actions.** Each
  mutation invalidates the specific query keys it affects (`orpc.<ns>.<proc>.key()`); there is no
  global invalidate-everything cache (see `apps/web/src/orpc/query-client.ts`).
- **Auth gating is per-page, on purpose.** Every protected page calls
  `requireUser("/literal-path")` itself (behind `<Suspense>`); `apps/web/src/proxy.ts` only adds an
  optimistic 307 to login when no session cookie is present, for the paths in
  `src/auth/protected-routes.ts` and its literal matcher. A new protected page goes in both.
- **Cache Components and Partial Prefetching are on** (`apps/web/next.config.ts`). Request data
  (`headers()`, the session, `params`, `searchParams`, `usePathname`) sits inside `<Suspense>`;
  route segment `dynamic`/`revalidate` exports are not allowed.
- **No `any`, no non-null `!`, no `as` casts** (a justified `// SAFETY:` comment is the
  exception). Kebab-case filenames. Model state so illegal states can't be represented.
- **`pnpm db:push` is destructive on a dirty database.** `pnpm db:push-remote` targets production;
  never run it from an agent session.
- **Dates.** Record and grid values use `formatDateForDisplay` from
  `@repo/datagrid/lib/data-grid-values` (the viewer's locale and time zone, 4-digit year).
  `apps/web/src/lib/format.ts` is for pinned-UTC text, such as an API key's expiry.

## Map

```
apps/web/src/app/
  (marketing)/      landing, privacy, terms
  (auth)/auth/      login · register · password-reset · password-update
  (auth)/invite/[id] accept an invitation
  (app)/            home · objects/[slug] (grid) · objects/[slug]/[recordId] · settings/*
  (docs)/docs/      fumadocs, content in apps/web/content/docs
  api/              auth · orpc · v1 (OpenAPI) · mcp · runs/[runId]/continue · search (docs)
apps/web/agent/     the eve copilot: instructions, tools, channel auth
packages/contract/  the oRPC contract + shared CRM schemas (values, filters, views, attributes)
packages/service/   routers, auth, data sources, record service, plugin runtime, run engine,
                    AI model factory, API keys, agent tools, MCP server
packages/plugin-sdk/ plugin authoring API (manifest · server · app)
packages/db/        Drizzle schema + client
packages/ui/        shadcn base-vega components + AI components (components/ai)
packages/datagrid/  tablecn data grid (TanStack Table v9)
plugins/            web-search · ai-enrich · copilot-instructions
```

`CLAUDE.md` carries the Claude-specific conventions and the short command list.
