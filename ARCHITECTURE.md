# Architecture

dataembed is an AI-native CRM where everything is customizable: the objects, the fields, the
views, the data source the records live in, the agent that works on them, and the features
(plugins) bolted on. Think Attio or Salesforce, but the records can live in **your own
Postgres**, the agent can be **yours or ours**, and features ship as **plugins** built on the
same API core uses.

This file is the map. `AGENTS.md` is the runnable guide; `CLAUDE.md` the Claude conventions.

## Principles

1. **Core uses the same API as plugins.** A plugin capability that performs a core action is the
   path core uses for that action (borrowed from bb). Built-in field types register through the
   same field-type registry plugin field types do; agent tools, MCP tools, the OpenAPI surface
   and the UI all go through one record service.
2. **Every UI feature is agent-callable.** Anything a person can do in the grid, the built-in
   copilot, an external agent over MCP, or a script over `/api/v1` can do too, through the same
   authorization.
3. **The customer's database is the source of truth.** We never copy a connected source's rows
   into ours. App-only data (views, AI values, plugin data, the activity log) lives in our
   database in an **overlay** keyed by `(attributeId, recordId)`.
4. **Missing configuration disables, never crashes.** No AI key → AI features say so. No search
   key → the web-search plugin reports `needs-configuration`.
5. **Workspace = better-auth organization.** Every app table carries `organization_id`, read from
   the verified principal (the session's active organization, or an API key's workspace), never
   from client input. See [Workspaces and members](#workspaces-and-members).

## Packages

```
apps/web/                 Next.js 16 app (cacheComponents) + the eve copilot under agent/
packages/contract/        oRPC contract: zod inputs, type-only outputs, CRM value/filter/view schemas
packages/db/              Drizzle schema (auth + app metadata tables) and the app client
packages/service/         implements the contract: routers, auth, data sources, record service,
                          plugin runtime, run engine, AI model factory, API keys, MCP server
packages/plugin-sdk/      plugin authoring types + define helpers (server and app subpaths)
packages/ui/              shadcn base-vega primitives + AI components (trace, shimmer, loader)
packages/datagrid/        tablecn data-grid + data-table filter/sort menus (re-vendored, base UI)
plugins/web-search/       "Find records" from the web (Exa, Parallel, Firecrawl, gateway search)
plugins/ai-enrich/        AI attribute type: prompt → value per record, with evidence
plugins/copilot-instructions/  workspace-level instructions for the built-in copilot
```

Dependency direction: `contract → db(types only)`, `plugin-sdk → contract`, `plugins/* →
plugin-sdk, contract, ui, datagrid`, `service → contract, db, plugin-sdk, plugins/* (server
entries)`, `web → everything`. Plugins never import `@repo/service` or `@repo/db`; they get
capabilities through the `PluginContext` the runtime hands them.

## Data model (our database)

All tables are `pgTable.withRLS`, keyed by `organization_id → organization.id on delete cascade`.

| Table                 | Purpose                                                                                                                                                                                                                                                                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data_source`         | A Postgres the workspace's objects live in. `kind: managed \| postgres`. Connection fields + `secret` (AES-256-GCM envelope of the password; never projected to clients), `ssl_mode`, `access_mode: read_only \| read_write`, `schemas[]`, `managed_schema`, status.                                                                        |
| `object`              | A table exposed as a CRM object (People, Companies, Deals, or anything introspected). `source_schema/source_table`, `primary_key[]` (null ⇒ read-only, no record pages, no overlay), labels, icon, `label_attribute_id`, `can_insert/update/delete`, `approx_rows`, `origin: managed \| introspected`.                                      |
| `attribute`           | A field on an object. `type` (core type id or `<pluginId>/<type>`), `storage: column \| overlay`, `column_name`/`pg_type`/`is_array` for column storage, flags (`is_nullable`, `is_primary_key`, `is_read_only`, `is_system`, `is_hidden`), `config` jsonb (per-type: select options, currency code, relation target, AI prompt…), `drift`. |
| `record_value`        | The overlay: `(attribute_id, record_id)` → `value` jsonb + `status` (`idle/queued/running/done/failed`) + `error` + `provenance` (actor, sources, evidence, model). AI and plugin attribute values live here for every source kind.                                                                                                         |
| `record_event`        | Activity timeline + audit log per record: `created/updated/deleted/enriched/comment`, actor (`user/agent/plugin/api_key`), `changes[]`.                                                                                                                                                                                                     |
| `view`                | Saved table view per object: `config` jsonb (`ViewConfig`: columns, filter, sorts, row height).                                                                                                                                                                                                                                             |
| `plugin_installation` | Per-workspace plugin state: `enabled`, `settings` jsonb (non-secret), `secrets` (GCM envelope of a JSON map, write-only over the API).                                                                                                                                                                                                      |
| `plugin_kv`           | Small per-workspace plugin storage `(organization_id, plugin_id, key) → jsonb`.                                                                                                                                                                                                                                                             |
| `run` / `run_event`   | Long-running plugin work (enrich a column, find records): status, progress, cursor `state`, lease + heartbeat, result; events are the run log.                                                                                                                                                                                              |
| `ai_settings`         | Workspace model config: `provider: gateway \| anthropic \| openai`, `model`, encrypted BYO key.                                                                                                                                                                                                                                             |
| `api_key`             | Workspace API keys for agents and scripts: sha256 `hash`, display `prefix`, `scopes[]`, `created_by`, `last_used_at`, `revoked_at`. A key acts for its creator with their current role (admin-only operations need an admin creator); removal or leaving revokes it for good, a ban pauses it, and its runs fail once it loses access.      |
| `agent_thread`        | Copilot chat threads: owner user, title, `eve_session_id`.                                                                                                                                                                                                                                                                                  |

### Records

A **record id** is the canonical text of the object's primary key: the value itself for a
single-column key (`"42"`, a uuid), a JSON array of text values for a composite key. Rows travel
as:

```ts
interface RecordRow {
  id: string; // record id
  values: Record<AttributeId, JsonValue>; // column + overlay values, keyed by attribute id
  cells: Record<AttributeId, CellMeta>; // overlay attributes only: status, error, provenance
}
```

Values are normalized by the adapter: numbers → `number` (or string when not a safe integer),
`date` → `YYYY-MM-DD`, `timestamp/timestamptz` → ISO string, arrays → arrays, json → `JsonValue`.

A write's bookkeeping (its overlay values and the activity event) lands in our database, the
change in the source (`crm/write-bookkeeping.ts`): ours is prepared inside the source's open
transaction, the source commits, then ours commits.

- **Before ours is prepared**, a bookkeeping failure rolls the source back: nothing is written
  anywhere.
- **After that**, a failure of ours (a lost connection, or the 3 s it waits for the source's
  COMMIT running out: it holds an app connection and the overlay rows' locks meanwhile) is
  replayed in a new transaction once the source commits, up to three times, each after checking
  that no earlier attempt committed. A first attempt still open on the server (our side lost its
  connection, the server didn't) is terminated before the replay, or waited out when the server
  refuses. A replay never overwrites an overlay value another write changed since, and writes
  nothing for a record deleted since (`crm/replay-guard.ts`). It dates both its events and the
  overlay values it writes when the first attempt started: the timeline keeps the order the
  source committed in, and a replay of a later write of the same cell still counts the value
  this one wrote as older than itself. Nothing is replayed after the source failed.
- **Slots.** Bookkeeping transactions run on the app pool (10 connections) in slots of two
  lanes, each handed out round-robin across the workspaces waiting for it. **External** slots (4
  per process, 2 per workspace) are for first attempts of writes to a connected database, whose
  COMMIT we don't control. **Fast** slots (2 per process, 1 per workspace) are for everything
  that never waits on such a COMMIT: managed-source writes, overlay-only updates and every
  replay. A write that can't get a slot within the source's 5 s budget fails as a timeout
  (GATEWAY_TIMEOUT) and changes nothing; so does an update that only writes overlay values.
- **The limit that remains:** workspaces are free to make, so someone with many of them, each
  with a slow connected database, can hold every external slot and delay other workspaces'
  writes to connected databases (up to the write's budget, then a timeout). Managed-source
  writes, overlay-only writes and replays don't wait behind them.
- **Two rare splits remain:** a replay that keeps failing, where the change stands without its
  bookkeeping (it is logged with the record ids, and the write still succeeds), and a source
  deadline firing during its COMMIT, reported as a failure (so ours rolls back) even if that
  COMMIT lands.
- **A pnpm patch to postgres.js** (`patches/postgres@3.4.9.patch`) makes a query on a closed
  connection, such as the ROLLBACK after a lost connection, reject instead of crashing the
  process, and keeps a transaction whose connection was lost from sending anything more (its
  COMMIT or ROLLBACK included) on that connection once the pool has reconnected it for someone
  else. Drop it after an upgrade that fixes this upstream.

### Attribute types

Core types (registered through the same registry plugins use, `packages/service/src/crm/field-types`):

| Type               | Managed column                   | Grid cell             | Filter variant                  |
| ------------------ | -------------------------------- | --------------------- | ------------------------------- |
| `text`             | `text`                           | short-text            | text                            |
| `long_text`        | `text`                           | long-text             | text                            |
| `number`           | `numeric`                        | number                | number                          |
| `currency`         | `numeric` (+`config.currency`)   | number                | number                          |
| `rating`           | `smallint` (1–5)                 | number                | number                          |
| `checkbox`         | `boolean`                        | checkbox              | boolean                         |
| `date`             | `date`                           | date                  | date                            |
| `timestamp`        | `timestamptz`                    | date                  | date                            |
| `select`           | `text` (+`config.options`)       | select                | multiSelect (scalar IN)         |
| `multi_select`     | `text[]`                         | multi-select          | multiSelect (array overlap)     |
| `email` / `phone`  | `text`                           | short-text            | text                            |
| `url`              | `text`                           | url                   | text                            |
| `record_reference` | `uuid` + FK (`config.reference`) | relation chip         | none (`isEmpty` / `isNotEmpty`) |
| `json`             | `jsonb`                          | long-text (read-only) | none                            |

Plugin types are namespaced: `ai-enrich/ai` is an overlay attribute whose `config` carries the
prompt, output type and grounding.

Introspection maps Postgres types onto these (`packages/service/src/datasource/postgres/type-map.ts`);
foreign keys become `record_reference` attributes; enums and `CHECK (c IN (...))` become `select`.

### Filters, sorts, paging

One AST, shared by the grid UI, the server compiler, the agent tools and MCP (`@repo/contract`
`crm/filter-schema.ts`). Operators follow tablecn's data-table set plus `startsWith/endsWith`:

```ts
type FilterOperator =
  | "iLike"
  | "notILike"
  | "startsWith"
  | "endsWith"
  | "eq"
  | "ne"
  | "inArray"
  | "notInArray"
  | "lt"
  | "lte"
  | "gt"
  | "gte"
  | "isBetween"
  | "isRelativeToToday"
  | "isEmpty"
  | "isNotEmpty";
interface FilterGroup {
  join: "and" | "or";
  conditions: FilterCondition[];
} // ≤ 50
interface FilterCondition {
  attributeId: string;
  operator: FilterOperator;
  value: string | string[];
}
interface SortItem {
  attributeId: string;
  direction: "asc" | "desc";
} // ≤ 5
```

The compiler (`datasource/postgres/compile.ts`) only emits identifiers that exist in the object's
metadata (quoted by our own `quoteIdent`, never postgres.js `sql(name)`), binds every value as a
`$n::cast` parameter, escapes LIKE wildcards, treats `ne/notInArray` as NULL-inclusive, and does
date math with half-open ranges in the query's time zone: `records.list` takes an IANA `timeZone`
(the grid sends the viewer's; default UTC), and the agent tools use UTC. `isRelativeToToday`
matches one unit window (`"-7 days"` is that single day; "the last 7 days" is `isBetween`).
Overlay conditions are evaluated in our database first and pushed down as `pk = ANY($n)` (capped
at 5,000 keys). Overlay attributes are not sortable in v1. Paging is keyset (`(sort cols…, pk)`, opaque base64url cursor), limit ≤ 200;
counts are `reltuples` estimates without a filter and capped (`10,000+`) with one.

## Data sources

```
packages/service/src/crypto/
  secret-box.ts            AES-256-GCM envelopes (key ring: DATA_ENCRYPTION_KEY, and the
                           HKDF(BETTER_AUTH_SECRET) fallback so old envelopes still open)
  derive-secret.ts         HKDF helpers for derived keys (agent tokens, run engine)
packages/service/src/datasource/
  adapter.ts               DataSourceAdapter interface + ObjectBinding
  record-id.ts             canonical record ids (single key value, or JSON array for composites)
  pool-cache.ts            LRU of postgres.js pools keyed by dataSourceId:secretVersion
  postgres/connect.ts      host parsing, SSRF guard (private ranges blocked unless
                           DATA_SOURCE_ALLOW_PRIVATE_HOSTS), pinned IP + verified TLS name
  postgres/introspect.ts   pg_catalog introspection (tables, columns, keys, FKs, enums, CHECK lists)
  postgres/type-map.ts     pg type → column kind, allowlisted cast and attribute type
  postgres/binding.ts      every identifier checked against the ObjectBinding
  postgres/compile*.ts     filters, sorts, search, keyset cursors → parameterized SQL
  postgres/normalize.ts    text ↔ JSON values per column kind
  postgres/adapter.ts      test, introspect, list, count, getMany, insert, update, delete — each in
                           a transaction with SET LOCAL timeouts (READ ONLY for read_only sources)
                           and a client-side deadline
  managed/schema-manager.ts  DDL for managed sources: CREATE SCHEMA ws_<id>, CREATE TABLE per
                           object, ALTER TABLE ADD/DROP COLUMN per attribute, advisory-locked
```

- **Managed** (`kind: managed`): every workspace gets one at bootstrap — a schema `ws_<id>` in
  our own Postgres, with People, Companies and Deals created as real tables. Creating objects and
  attributes runs DDL. It uses the same `PostgresAdapter` on the app connection, so the code path
  is identical to a connected database; "eject" is `pg_dump -n ws_<id>` + repoint.
- **Postgres** (`kind: postgres`): the user's database. Connect → test → introspect → pick tables
  → objects + attributes are created from the snapshot. Read-only by default. New attributes on
  these objects are overlay-only; DDL never runs against a customer database.
- **Encryption key.** Passwords, plugin secrets and BYO model keys are AES-256-GCM envelopes with
  the row identity as additional data. Set `DATA_ENCRYPTION_KEY` in production: without it the key
  is derived from `BETTER_AUTH_SECRET`, so rotating the auth secret would make every stored secret
  undecryptable (they'd have to be re-entered).

## Plugins

First-party plugins are workspace packages compiled into the app and enabled per workspace — no
runtime install, no third-party code in-process (that comes later via MCP/webhooks). A plugin is
three entries from `@repo/plugin-sdk` (`apps/web/content/docs/plugins.mdx` has a complete example
that typechecks against it):

```ts
// plugins/<id>/src/manifest.ts — client-safe
export const manifest = definePluginManifest({
  id: "ai-enrich", name: "AI attributes", description, icon: "sparkles", category: "ai",
  defaultEnabled: true,
  requiresAi: true,                   // or requiresAnySecret: ["exaApiKey", …]
  settings: {},                       // { maxResults: { type: "number", label, min, max, default } }
  secrets: {},                        // { exaApiKey: { label, env: "EXA_API_KEY" } }
});

// plugins/<id>/src/server.ts — server only
export default definePluginServer(manifest, (api) => {
  api.fieldTypes.register({ type: "ai", label: "AI", description, icon, filterVariant: "text",
                            config: aiConfigSchema, cellAction: "run-cells" }); // always overlay
  api.actions.register({ id: "run-column", target: "attribute", title, description, icon,
                         input: z.object({...}), readOnly?, destructive?, agent?,
                         requires?: ["insert" | "update" | "delete"],  // object capabilities
                         execute: async ({ ctx, input, target }) =>
                           ({ kind: "run", run: await ctx.runs.start({ jobId, input, title }) }) });
  api.jobs.register({ id: "fill-column", input, state,
                      step: async ({ ctx, input, run, state }) => ({ state, progress, done }),
                      onAbandon?: async ({ ctx, input, state, outcome, error, lastStepFailed }) =>
                        { /* release what the run holds */ } });
  api.events.on("record.created", async ({ ctx, event }) => { ... });
  api.instructions.contribute(async ({ ctx }) => "...");
  api.methods.register({ id, input, output, handler: async ({ ctx, input }) => ... });
  api.status.check(async ({ ctx }) => ({ ready, message }));
});

// plugins/<id>/src/app.tsx — client
export default definePluginApp(manifest, {
  fieldTypes: [{ type: "ai", Cell, ConfigForm, validateConfig }],
  actionForms: { "run-column": Form },     // optional; default is a schema-driven form
  SettingsPanel,                            // optional; rendered above the manifest's settings form
});
```

`PluginContext` (handed to every execute/step/handler) is workspace-scoped: `workspace`, `actor`,
`settings`, `secrets.get(key)` (falls back to the declared env var), `records` (the record
service; `setCells({ object, cells, onlyIfStatus? })` writes plugin cells, and with
`onlyIfStatus` only those whose stored status still matches, atomically), `objects`,
`ai.model()` / `ai.modelId()` (the workspace's model, BYO key or gateway; null when AI isn't
configured), `web.fetchPage(url)` (SSRF-guarded page fetch → text), `kv`,
`runs.start({ jobId, input, title })`, `log`, `signal`.

**Authority.** A plugin's writes are recorded as the plugin (`actor.type: "plugin"`). An action
or method keeps the scopes of the caller who invoked it (a person, the copilot, or an API key
over MCP or `/api/v1`), and so does any run it starts. Event handlers are different: enabling a
plugin authorizes its automations, so a handler — and every run it starts — acts with all of the
workspace's scopes, whatever key or agent caused the event (a record created by a records-only
key still gets its AI attributes filled). A plugin never hears events its own writes caused.

Plugin app entries render inside the app; Tailwind finds their classes through the `@source`
line for `plugins/*/src` in `apps/web/src/app/styles/globals.css` (the datagrid's come with
`@repo/datagrid/styles.css`, which it imports), so a new plugin under `plugins/` needs no style
wiring.

Actions are the unit of capability: they appear in the grid (object toolbar, row/bulk menus,
column menus by `target`), to the copilot and MCP clients through `list_actions`/`run_action`,
and via `plugins.runAction` on `/api/v1`. Inputs are zod; UIs render a schema-driven form unless
the app entry supplies one. An action declared `readOnly` changes nothing (e.g. web search), so
the copilot runs it without asking for approval; every other action waits for the person. An
action's `requires` names the object capabilities it needs (`insert`, `update`, `delete`): it is
hidden on, and refused for, objects without them. Long work returns a `run` driven by the **run
engine** (`packages/service/src/runs`): a DB lease + heartbeat, steps executed in `after()` with
a time budget, re-kicked when a reader sees a stale lease, cooperatively cancellable. A normal
cancel is the step's job: it sees `run.isCancelled()`, releases what the run holds and returns,
and `onAbandon` isn't called. A run the engine ends without a step that settled it gets the
job's `onAbandon` once, best effort:

- a cancel that came while a step was failing, or a throwing clean-up step of a run cancelled
  before it started (`outcome: "cancelled"`);
- retries exhausted, or at once for a permanent failure (`failed`, with the run's error);
- the plugin turned off, or the starter (person or key) losing access (`failed`, with that
  reason).

Its saved `state` may be a step behind and other runs may hold the same cells, so jobs release
with `setCells({ onlyIfStatus: ["queued", "running"] })`, and look for work started but not
saved only when `lastStepFailed`: true when the run ended after a step that threw, even if that
step's retry was then refused.

Registries: `packages/service/src/plugins/registry.ts` (server entries, static imports) and
`apps/web/src/plugins/registry.ts` (app entries). Collisions (action ids, field types) fail
`registry.test.ts`.

## Agents

**Built-in copilot** — the eve agent in `apps/web/agent`, a chat over the workspace:

- Nine static tools, shared with MCP (`packages/service/src/agent-tools`): `describe_workspace`,
  `list_actions`, `query_records`, `get_record`, `create_record`, `update_record`,
  `delete_records`, `run_action` and `get_run`. They call the record service and plugin runtime
  in-process with the caller's workspace. Creates, updates and deletes wait for the person's
  approval in the UI; so does `run_action`, unless the action is declared `readOnly`.
- Plugin actions reach the copilot through `list_actions` + `run_action` (`describe_workspace`
  lists them too), so the tool list stays static and cache-friendly.
- Auth: the browser asks oRPC `agent.token` for a short-lived HMAC token
  `{userId, organizationId, threadId, exp}` and talks to `/eve/v1/*` with it as a bearer. The eve
  channel verifies it, pins every session route to the thread the token names (eve does not
  enforce session ownership itself), and checks that the person is still a member of the
  workspace and not banned, on every request and again before every model step and tool call. A
  follow-up message marks the thread active.
- Model: `ai_settings` per workspace — the AI Gateway by default, or a BYO Anthropic/OpenAI key,
  resolved per step.

**Bring your own agent** — external agents (Claude Code, Cursor, Codex, custom) operate the CRM:

- `/api/mcp` — an MCP server (Streamable HTTP, stateless) exposing the same tools as the
  copilot, authenticated with a workspace API key (`Authorization: Bearer de_…`).
- `/api/v1` — the OpenAPI surface of the whole contract, same API keys (scopes gate writes).
- Every write records its actor (`api_key:<name>`) on `record_event`.

## Workspaces and members

`member` and `invitation` are better-auth's organization tables. Roles are `owner`, `admin` and
`member`: owners and admins manage data sources, plugins, AI settings, API keys and the team;
only owners delete the workspace; everyone works with records, views and the copilot.

- **Reads go through oRPC** (`workspace.list`, `workspace.members` with what the viewer may do to
  each, `workspace.invitations` for owners and admins, and `workspace.invitation`, which is what
  an invite link shows the signed-in person whatever workspace they are in).
- **Changes go through better-auth's organization endpoints** (invite, accept, change role,
  remove, leave, set active, create, update, delete), with hooks in `packages/service/src/auth`:
  an invitation grants admin or member, never owner; only an owner removes an owner
  (`assertOwnerRemovesOwner`); a member who is removed or leaves has their API keys revoked;
  deleting a workspace drops its managed schema and closes its connected sources' pools
  (customer databases are untouched). An invitation's link is `/invite/<id>`, valid 7 days; it is
  emailed when Resend is configured and shown on the members page either way. The email and the
  invite page name the inviter, with their address only once they verified it (anyone can sign
  up with someone else's address), and the page shows it only to the invitation's recipient,
  while it is pending.
- **Reading a workspace one isn't in is refused up front.** better-auth's `get-organization` and
  `get-full-organization` clear the caller's active workspace before refusing a non-member, and
  as GETs they skip its origin check, so a link on another site could move a signed-in person out
  of their workspace. A `hooks.before` in `auth.ts` refuses a non-member first
  (`assertReadsOwnWorkspace`), and any GET under `/organization/` another site started
  (`isCrossSiteOrganizationRead`, from `Sec-Fetch-Site`).
- **Pending invitations, and so their links, are visible only to owners and admins.** Besides
  `workspace.invitations`, better-auth's own `list-invitations` and `get-full-organization`
  (which would list them, ids included, to any member) are restricted by a `hooks.before` in
  `auth.ts` (`INVITATION_LISTING_PATHS`). Anyone else sees an invitation only through its link
  (`workspace.invitation`, which masks the invited address).
- **A person has one membership per workspace** (a unique index on `member`): accepting an
  invitation to a workspace they already belong to is refused, and accepting one cancels the
  workspace's other pending invitations to that address. A database from before that index,
  production included, needs its duplicate memberships removed (their API keys moved to the
  membership that stays) before `pnpm db:push` or `pnpm db:push-remote` (see `AGENTS.md`,
  "Upgrading a database").
- **Workspace names** are one line (`collapseDisplayText`): each run of whitespace, control
  characters or zero-width spaces becomes one space; invisible format characters are removed (the
  soft hyphen, direction marks, embeddings, overrides and isolates); the zero-width joiner and
  non-joiner, variation selectors and emoji tag characters are kept (scripts such as Persian and
  Sinhala, and emoji sequences, are spelled with them); and the name is NFC-normalized. The
  result is at most 60 UTF-16 code units (an emoji can count as two) and needs at least one
  visible character (`hasVisibleText`: not only joiners, variation selectors, tag characters,
  marks, whitespace or blank characters such as the Hangul fillers). Creating or renaming a
  workspace with a name that breaks either rule after that is refused (`storableWorkspaceName`).
  The name a personal workspace is given is cut to fit ("My workspace" when the person's name has
  nothing visible), and a name stored before the rule is shown as the rule would store it, cut to
  fit, or as the workspace's slug when nothing visible is left (`shownWorkspaceName`).
- **The session's workspace** is its active organization while the person belongs to it, else
  their oldest membership; someone left without any workspace (removed from every one, or their
  last one deleted) gets a new personal one (`ensurePersonalWorkspace`, once per person under
  concurrent requests). Requests in the process creating it share that attempt and wait for it
  to finish. Requests elsewhere, and any request still waiting for one of the process's 2
  creation slots (`PERSONAL_WORKSPACE_MAX_CREATING`), give up after 15 s with
  SERVICE_UNAVAILABLE ("Your workspace is still being set up. Reload the page in a moment.").
- **Stale tabs.** Pages send the workspace they were rendered for (`x-dataembed-workspace`), so a
  tab left on another workspace (another tab switched, or the person was removed) gets CONFLICT
  rather than acting in the new one. The tab then reloads in the session's workspace, or goes
  home from a page of one workspace's own things: any object page (its records grid or a
  record), an object's settings, a data source or a plugin (`leaveTargetFor`). The next page
  says why, and that a change was lost when the refused call was a write (`isWriteProcedure`).
  With work open on the page (typed text, a field being edited, a dialog) the tab stays instead,
  and a toast asks the person to reload; the toast clears once calls succeed again (another tab
  switched back). Switching, creating, leaving or deleting a workspace, or accepting an
  invitation, in the same tab never triggers it: the tab holds its calls until the new page
  opens (`expectWorkspaceChange`). See `apps/web/src/orpc/stale-tab-guard.ts`.
- **Auth rate limits** are stored in Postgres, per client IP and path: sign-in 10/min, sign-up
  5/min, password-reset requests 3 per 5 min, and the other paths that check a password 5/min
  (changing or resetting it, `verify-password`); other auth paths 100/min (a few more are
  stricter, such as invitations and creating workspaces). Behind a proxy the client IP comes from
  `AUTH_CLIENT_IP_HEADER` or `AUTH_TRUSTED_PROXIES`, on Vercel from its headers
  (`auth/client-ip.ts`).

## Web app

```
(marketing)/                 landing
(auth)/auth/*                login · register · password reset
(auth)/invite/[id]           accept or decline an invitation
(app)/home                   workspace home: objects, recent activity, onboarding
(app)/objects/[slug]         records grid (views, filter/sort, inline edit, AI columns, actions)
(app)/objects/[slug]/[id]    record page: fields, related records, activity, AI cells
(app)/settings/workspace     General: rename the workspace, delete it (owners)
(app)/settings/members       members and roles, invitations, leave the workspace
(app)/settings/data-sources  connect Postgres, test, import tables
(app)/settings/objects       objects + fields editor
(app)/settings/plugins       enable/disable, settings, secrets
(app)/settings/ai            model provider, BYO key, API keys, MCP setup
```

The copilot panel docks on the right of every `(app)` page and receives the current object, view
and selection as client context. The sidebar's workspace menu switches between the person's
workspaces and creates new ones.

## Not in v1

Kanban/calendar views, lists (Attio-style list entries), sorting by overlay attributes,
third-party plugin install, OAuth for MCP, outbound webhooks, private-network data sources,
real-time collaboration.
