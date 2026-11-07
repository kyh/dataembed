# Architecture

dataembed is an AI-native CRM where everything is customizable: the objects, the fields, the
views, the data source the records live in, the agent that works on them, and the features
(plugins) bolted on. Think Attio or Salesforce, but the records can live in **your own
Postgres**, the agent can be **yours or ours**, and features ship as **plugins** built on the
same API core uses.

This file is the map. `AGENTS.md` is the runnable guide; `CLAUDE.md` the Claude conventions.

## Principles

1. **Core uses the same API as plugins.** A plugin capability that performs a core action is the
   path core uses for that action (borrowed from bb). Core's field types, table, record page, home,
   sidebar, data sources and starter objects are plugins themselves, declared in manifests on the
   same SDK as any other; agent tools, MCP tools, the OpenAPI surface and the UI all go through one
   record service.
2. **Every UI feature is agent-callable.** Anything a person can do in the grid, the built-in
   copilot, an external agent over MCP, or a script over `/api/v1` can do too, through the same
   authorization.
3. **The customer's database is the source of truth.** We never copy a connected source's rows
   into ours. App-only data (views, AI values, plugin data, the activity log) lives in our
   database in an **overlay** keyed by `(attributeId, recordId)`.
4. **Missing configuration disables, never crashes.** No AI key → AI features say so. No search
   key (and no AI Gateway model) → the web-search plugin reports `needs_configuration`.
5. **Workspace = better-auth organization.** Every app table carries `organization_id`, read from
   the verified principal (for someone signed in, the workspace the request names by its slug —
   the page's URL, or the header its calls carry — once they are checked to be a member of it; an
   API key's or an OAuth grant's workspace, or the one the copilot's token names), never from an
   id the client sends. See [Workspaces and members](#workspaces-and-members).

The product follows Twenty: a CRM its users shape themselves. The plugin architecture is anchored
on [bb](https://github.com/get-bb/bb), and layered defaults with provenance come from herdr: a
layout says whether each section's place, visibility and options came from its declaration or a
layer (`LayerSource`, `packages/contract/src/layout/layout-schema.ts`).

## Packages

```
apps/web/                 Next.js 16 app (cacheComponents) + fumadocs docs + the eve copilot
                          under agent/
packages/contract/        oRPC contract: zod inputs, type-only outputs, CRM value/filter/view
                          schemas, layouts (layout/), the slot catalog (plugin/slots.ts)
packages/db/              Drizzle schema (auth + app metadata tables) and the app client (every
                          transaction opens arming its idle timeout and keepalives)
packages/service/         implements the contract: routers, auth, data sources, record service,
                          layouts, plugin runtime, run engine, AI model factory, API keys, MCP
                          server
packages/plugin-sdk/      plugin authoring: define helpers (manifest, server and app subpaths),
                          contribution types (contributions/*), load errors (errors), shared
                          helpers (model-error, util, testing)
packages/bundled-plugins/ the composition root: every bundled plugin's manifest, server and app
                          entry, by id
packages/ui/              shadcn base-vega primitives + AI components (message, prompt input, trace,
                          approval card, shimmer text, loading state)
packages/datagrid/        tablecn data-grid + data-table filter/sort menus (vendored, Base UI)
plugins/core-fields/      the core field types
plugins/core-record/      the record page's sections: fields, related records, activity
plugins/core-home/        the home page's sections: objects, get started, recent activity
plugins/core-nav/         the sidebar's sections: home, objects, settings
plugins/crm-starter/      the Sales template: Companies, People and Deals, with a Pipeline board
plugins/postgres-source/  the connect form and details of the postgres data-source kind
plugins/kanban/           the board view type
plugins/copilot/          the copilot's panel: chat, approvals, the page's context
plugins/ai-enrich/        AI field type: prompt → value per record, with evidence
plugins/web-search/       "Find records" from the web (Exa, Parallel, Firecrawl, gateway search)
plugins/copilot-instructions/  workspace notes for the built-in copilot and MCP clients
```

Two of the 13 bundled plugins have no package: `core-views` and `managed-source` are manifests in
`packages/bundled-plugins/src/core`, since what they contribute lives in the app and the service.
[Plugins](#plugins) lists all 13.

Dependency direction: `db → contract`, `ui → contract`, `datagrid → contract, ui`,
`plugin-sdk → contract, datagrid`, `plugins/* → plugin-sdk, contract, ui, datagrid`,
`bundled-plugins → contract, plugin-sdk, plugins/*`, `service → bundled-plugins, contract, db,
plugin-sdk`, `web → everything`. Plugins never import `@repo/service`, `@repo/db` or the web app:
they get capabilities through the `PluginContext` the runtime hands them and the host the app
hands them.

## Data model (our database)

All tables are `pgTable.withRLS`; the app's are keyed by `organization_id → organization.id on
delete cascade`. Our own database needs PostgreSQL 15 or later: `layout`'s unique key is
`NULLS NOT DISTINCT`.

| Table                 | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data_source`         | A Postgres the workspace's objects live in. `kind: managed \| postgres`, the data-source kinds plugins contribute. `name` (unique in the workspace: `name_key`), `connection` jsonb (the kind's settings, never a secret), `secrets` (AES-256-GCM envelope of the kind's credentials; never projected to clients), `secret_version`, `access_mode: read_only \| read_write`, `schemas[]`, status.                                                   |
| `object`              | A table exposed as a CRM object (People, Companies, Deals, or anything introspected). `source_schema/source_table`, `primary_key[]` (null ⇒ read-only, no record pages, no overlay), labels (the plural one, its name, unique in the workspace: `name_key`), icon, `label_attribute_id`, `can_insert/update/delete`, `approx_rows`, `origin: managed \| introspected`, `position` (one order for the sidebar, home and lists).                      |
| `attribute`           | A field on an object. `label` (unique in its object: `label_key`), `type` (core type id or `<pluginId>/<type>`), `storage: column \| overlay`, `column_name`/`source_type` (the column's type as its kind spells it)/`is_array` for column storage, flags (`is_nullable`, `is_primary_key`, `is_read_only`, `is_system`, `is_hidden`), `config` jsonb (per-type: select options, currency code, relation target, AI prompt…), `drift`.              |
| `record_value`        | The overlay: `(attribute_id, record_id)` → `value` jsonb + `status` (`idle/queued/running/done/failed`) + `error` + `provenance` (actor, sources, evidence, model). AI and plugin attribute values live here for every source kind.                                                                                                                                                                                                                 |
| `record_event`        | Activity timeline + audit log per record: `created/updated/deleted/enriched/comment`, actor (`user/agent/plugin/api_key/oauth/system`), `changes[]` (a value a later edit replaced first is `superseded`), `announce_at` (plugins still to be told, at least once).                                                                                                                                                                                 |
| `record_write_intent` | The outbox of source writes not booked yet (see Records): `write_id`, its `seq` and `seq_at`, the bookkeeping `plan`, the source transaction's `source_xid` and `source_identity`, `clears`, and the sweep's `next_attempt_at` (lease or backoff), `attempts` and `last_error`. Inserted right before the source COMMIT; booking the write deletes it.                                                                                              |
| `view`                | Saved view per object: `type` (`table`, or a plugin's: `kanban/board`), `config` jsonb (`ViewConfig`: columns, filter, sorts, row height, and `options` per view type), `owner_user_id` (a personal view's owner; null: shared), `position`. See [Views](#views).                                                                                                                                                                                   |
| `plugin_installation` | Per-workspace plugin state, keyed by `(organization_id, plugin_id)`: `enabled` (null: the plugin follows its tier; core plugins never get a value), `settings` jsonb (non-secret), `secrets` (GCM envelope of a JSON map, write-only over the API). No row: the manifest's defaults, until a change stores one.                                                                                                                                     |
| `plugin_kv`           | Small per-workspace plugin storage `(organization_id, plugin_id, key) → jsonb`.                                                                                                                                                                                                                                                                                                                                                                     |
| `layout`              | One layer of a page's layout: `surface`, `object_id` (the record page's object; null for the shell and home), `user_id` (a member's layer; null: everyone's), `doc` (the layer's changes to the defaults), `revision`. See [Layouts and slots](#layouts-and-slots).                                                                                                                                                                                 |
| `layout_revision`     | A layer's saved versions, keyed by `(layout_id, revision)`: `doc`, `change`, `actor`. The last 50 per layer are kept.                                                                                                                                                                                                                                                                                                                               |
| `run` / `run_event`   | Long-running plugin work (enrich a column, find records): status, progress, cursor `state`, lease + heartbeat, result, an optional idempotency `key` (one run per plugin and key); events are the run log.                                                                                                                                                                                                                                          |
| `ai_settings`         | Workspace model config: `provider: gateway \| anthropic \| openai`, `model`, encrypted BYO key. No row: the AI Gateway with `AI_DEFAULT_MODEL`.                                                                                                                                                                                                                                                                                                     |
| `api_key`             | Workspace API keys for agents and scripts: sha256 `hash`, display `prefix`, `scopes[]`, `created_by`, `expires_at`, `last_used_at`, `revoked_at`; for a key an agent made, `issued_by_key_id` or `issued_by_consent_id` and `issued_by_name`. A key acts for its creator with their current role; removal or leaving revokes it for good, a ban pauses it, its runs fail once it loses access, and revoking it revokes every key issued through it. |
| `oauth_*`             | OAuth for MCP (oauth-provider's tables): clients, the MCP resource, grants (`oauth_consent`: person, app, scopes, `reference_id` = the workspace, deleted with it), hashed tokens. The workspace an authorization is for rides in its request (`workspace=<slug>`), never in the session.                                                                                                                                                           |
| `agent_thread`        | Copilot chat threads: owner user, title, `eve_session_id`.                                                                                                                                                                                                                                                                                                                                                                                          |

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

Values are normalized by the reader: numbers → `number` (or their text when a number would lose
precision: an integer past the safe range, a `numeric` of over 15 significant digits; a float
column is a double already, and so is a number in an overlay field unless it was written as text
a double would change), `date` → `YYYY-MM-DD`, `timestamp/timestamptz` → ISO string, arrays →
arrays, json → `JsonValue`. That text stays text to the screen: `getNumberCellValue` keeps any
text a double would change. `formatNumberCellValue` shows the digits stored, with no cap: text's
every digit, a double's shortest round-trip digits (what `String(n)` holds) written out in plain
decimals, grouped and marked in the viewer's locale at any length. A format's decimals are only a
floor, and a percent scales the decimal text, never the double. An exponent past any stored
number's point (`1e999999`, which only an overlay field's text can hold) shows as written. The
same number can read back as a double or as text, so cells compare numbers by value
(`getIsSameCellValue`): writing one over itself is no write.

A write's bookkeeping (its overlay values and the activity event) lands in our database, the
change in the source, never in one transaction (`crm/bookkeeping.ts`). Every write is ordered by
one `seq` (`record_write_seq`, CACHE 1, so it rises in real time across sessions), taken where the
write proved its records; its source write commits in the source's own transaction; then its
bookkeeping is booked in ours.

- **Where the `seq` is taken.** A write with a source part (create, update, delete) takes it in
  its source transaction, once its rows are written and deferred constraints checked (a deferred
  key makes an INSERT wait for a DELETE of its key there), right before COMMIT: its
  `RecordIntent` hook records the write's **intent** (`record_write_intent`: the plan, the source
  transaction's id and the source server's identity), whose INSERT takes the `seq`, in a short
  attempt on our database (2 s, resolving a COMMIT whose reply was lost included; no booking
  slot, since waiting for one would hold the source's locks). The INSERT locks the object's row
  (`FOR KEY SHARE`) and inserts only while the object still has the key the write's record ids
  are in. If our database can't record it, the source write rolls back: nothing is written
  anywhere. A write without a source part (an overlay-only update, `setCells`, a comment) proves
  its records in one READ ONLY transaction on the source (the lookup is the proof) and takes its
  `seq` there, before that transaction ends: one autocommit `nextval` (2 s). A comment's event is
  dated by its `seq`, as a write's are (`record_event.seq` has no column default: drizzle-kit
  reads a `nextval` default as a serial column, and the next push then fails halfway).
- **One advisory key per object orders what row locks can't** (`datasource/postgres/writer.ts`).
  A write's source transaction takes `pg_advisory_xact_lock[_shared](bigint)` on the object's key
  (the first 8 bytes of the sha256 of the quoted table name, so different tables, every
  workspace's managed tables in our database included, practically never share one): a create
  of a generated id and a prove shared, in their first statement; a create naming its id
  exclusive, in its first statement, so two creates of one id run one after the other and the
  second finds the first's row (CONFLICT); a delete exclusive, once it has locked its rows
  (`FOR UPDATE`, in key order), so a delete waiting for a row's lock holds nothing that creates
  and proves wait for; an update none when it locks its rows (they order it against deletes). A
  relation that can't lock rows (a view with DISTINCT, say) is ordered by the key alone: its
  deletes and updates take it exclusively in their first statement and hold it while they meet
  rows, their waits bounded by the lock timeout. So a create and a delete of one id, a prove and
  a delete of its record, two creates of one id, and two updates of a relation that can't lock
  rows apply in `seq` order, whether or not the source enforces the key as unique. A prove takes
  it on a `read_only` source too: another source may write the same table. A create whose values
  name an id that already names a row is CONFLICT before its INSERT: no upsert of a live record
  through a view's trigger, no duplicate on a key the source doesn't enforce. An edit or a delete
  of an id that names more than one row (rows another writer added) changes nothing and fails:
  "this object's key isn't unique".
- **Order.** A cell has two parts, each overwritten only by a write with a higher `seq` than the
  one that set it: its value (`value`, `provenance`, `value_seq`) and its status (`status`,
  `error`, `status_seq`). The timeline is ordered by `record_event.seq`. Writes may book in
  another order than their `seq`: one booking after a higher one leaves what that one set alone,
  and its event lists that value as `superseded` (the record never showed it: the web shows it as
  "replaced by a later edit", `records_events` marks it `superseded`), with no before. A change of
  a field we store is listed whenever the write set it, from the value stored when it books, even
  when that is the value it set ("set again"; `records_events` marks it `setAgain`): booking out
  of `seq` order, a write can't tell a
  value it repeats from one it restores after a lower write that books later (A → B → A, B
  superseded). Column changes are what the source replaced under the write's row lock, so one
  that replaced a value with itself is left out. So every write that set a stored value or
  changed a column has exactly one event per record, each part ends with the highest `seq`'s,
  and each field's before → after chain over the changes that weren't superseded is unbroken in
  `seq` order (the highest `seq`'s change is never superseded). A delete, and a create whose
  INSERT provably made a new row (a base table without rules, or an explicit id no row had that
  came back unchanged), **clear** (`record_event.clears`, and `record_write_intent.clears` while
  they are pending): they remove what writes ordered before them left on the record, and a write
  with a lower `seq` booking after them is tombstoned, its cells dropped (a write with a source
  part warns `VALUES_NOT_KEPT`, `setCells` drops them, an overlay-only update fails NOT_FOUND
  with nothing saved). A write booking before a clearing write ordered before it lists its
  changes from what that one will leave (it ended the record those cells belonged to), not from
  the cells it will clear. Every booking takes the advisory keys of the records it books events
  for, so two bookings of one record, one of them clearing, never interleave. A run's release
  (`setCells` with `onlyIfStatus`) changes status and error but keeps `status_seq`: it completes
  the mark it releases, so writes ordered after that mark still override it and writes ordered
  before it don't.
- **After the source COMMIT, the write stands.** Bookkeeping is retried for 15 s (one attempt at
  a time per write, each idempotent: events carry the write's id, `record_event.write_id`, unique
  per record; a retry that finds the write booked still reports the cells a concurrent delete
  dropped). If it doesn't land in time the write still succeeds, with a typed `warning`
  `RECORDING_DELAYED` (its record ids, and the Dataembed fields the returned record doesn't show
  yet): its intent stays, and the recovery sweep books it once the workspace is next used.
  `VALUES_NOT_KEPT` names the field values a delete or a re-create of the record at the same time
  ended. The web shows the first as a passing note and the second as a toast that stays; agent
  tools and MCP return them in their result; plugins log them to the run (info, warn). An error
  would invite a retry that creates the record twice. Writes with no source part fail instead
  (SERVICE_UNAVAILABLE or GATEWAY_TIMEOUT): nothing was saved.
- **Record announcements are at least once** (`crm/announcements.ts`): `record.created`,
  `record.deleted` and `record.updated` (with the fields it changed on the record: superseded
  values, and values set to what the field held, left out), one per record, each carrying its
  activity event's id (`eventId`); cell writes, comments and updates that changed nothing the
  record shows announce nothing, so enrichment can't trigger itself.
  The booking marks the events to announce (`record_event.announce_at`, a two-minute lease) in
  its own transaction; whoever booked the write (the request, or the sweep once it has settled
  its intents) delivers them after the COMMIT, in `seq` order, each once every listener of the
  one before settled, clearing each event's mark once it was delivered (and renewing the lease of
  the events still to come once it is half gone, so none is delivered again while its delivery
  runs). A process that stops in between, or a booking whose COMMIT's outcome our database
  couldn't confirm, leaves them marked, and the workspace's next sweep after the lease delivers
  them again. A
  plugin may so hear an event twice (same `eventId`; first-party handlers do their work once per
  id, ai-enrich through `runs.start({ key })`), never zero times while the workspace is used. A
  booking announces no record that a clearing write with a higher `seq` already ended, so a write
  booked late never tells listeners about a record that is gone (a create of a record deleted
  since, a delete of an id used again). Announcements follow booking order, which can differ from
  `seq` order (an update booked before the create it follows); each is true of the record when it
  is booked.
- **A COMMIT whose reply never came is resolved** (`datasource/postgres/outcome.ts`): from a
  dedicated connection (never the request's pool, which the failure may have ended), the
  transaction's backend is ended (`pg_terminate_backend`, matched by pid and transaction start),
  then its `txid_status` is polled, within 7 s in all, read in one statement with whether the
  server is in recovery and its **identity**: its system identifier (`pg_control_system()`, else
  the endpoint) and the timeline it writes WAL on (`pg_walfile_name(pg_current_wal_insert_lsn())`;
  not `pg_control_checkpoint()`, whose timeline stays the old one for minutes after a promotion),
  recorded with every write (`sys:<id>/tl:<n>`). A status is never used from another server, from
  another timeline (a promoted replica, a point-in-time restore: commits after the fork are gone
  there, their ids reused), from a server that never assigned the id (`txid_status` refuses it:
  restored to before it), or from a replica that may lag. A transaction not ended yet reads `in
  progress` and is polled again. Committed: the write succeeds. Aborted: it fails with its error.
  Unknown (the source unreachable for the whole budget, or its answer untrustworthy as above):
  `OUTCOME_UNKNOWN` (HTTP 502) with the record ids the write touched (a create's from its INSERT),
  to check before writing again; if it committed, the sweep books it once the source answers,
  and an untrustworthy one is dropped by the sweep with an error log. Every write's transaction
  commits durably (`synchronous_commit` raised from `off` to `local`), so no crash takes back a
  COMMIT the write was told of and reuses its id. A booking attempt's COMMIT on our database is
  resolved the same way (still unknown: an overlay-only write fails, saying that saving again is safe; a
  write with a source part warns `RECORDING_DELAYED`); an intent's only within its 2 s, since its
  source write holds its locks meanwhile (still unknown: the source write rolls back, and an
  intent that landed is dropped by the sweep, its source transaction aborted).
- **The recovery sweep** (`crm/bookkeeping-recovery.ts`) books, or drops, intents their request
  didn't book, and delivers again the announcements a process didn't finish: after the response
  of every request of the workspace, as part of its maintenance tick (`maintainWorkspace` in
  `runs/engine.ts`: every oRPC procedure, so the app's pages, `/api/v1`, MCP and the copilot,
  and every plugin context, so plugin runs and event handlers too; `after()`, at most every 30 s
  per workspace and process; no cron), it claims up to 10 due intents (`FOR UPDATE SKIP
  LOCKED`, leased for a minute, so concurrent sweeps never take the same one), reads their source
  transactions' outcomes on one dedicated connection per source, and books a committed write at
  its own `seq` and time, as its original actor, announcing it. An aborted one is dropped, logged.
  One still open, unreachable or failing is tried again, backing off from 30 s to an hour, for as
  long as it takes: a write the source may have committed is never dropped for how often it was
  tried. One whose outcome can't be known (another server or timeline answers, the source never
  assigned or no longer remembers the transaction) or whose plan doesn't parse is dropped with an
  error log naming the write, never booked on a guess. A data source's settings page shows how
  many of its writes wait (`DataSource.pendingWrites`). A workspace nobody uses keeps its intents
  and marks until it is used again. `AGENTS.md` shows how to list them.
- **An object's key can't change under its records' data.** Changing it is refused while
  overlay values, events or intents are stored under the current key: checked first, and again
  in the transaction that changes it, which locks the object's row (`FOR UPDATE`). Intents and
  bookings lock that row too (`FOR KEY SHARE`) and check the key their write's record ids are in
  (`PlanBase.key`), so a write either landed before the check (and is seen by it) or finds the
  key changed and saves nothing (CONFLICT).
- **The result is read back, within 5 s.** A write returns its records as stored, or only their
  ids (`readBack: false`, `WrittenRecord`) when it can't: the key lacks `records:read`, or the
  read failed or ran out of time (as when our database stopped answering). So a committed write
  always answers, within about 39 s at worst: its COMMIT's resolution (7 s), the 15 s budget
  (whose last attempt may run its 5 s deadline and a 7 s resolution) and the read-back. The oRPC,
  `/api/v1` and `/api/mcp` routes declare `maxDuration = 90`, room for the write and the sweep
  after it. The web never puts an ids-only record on screen (it would blank every field): it
  keeps what it shows and refetches.
- **Nothing of ours is open while a source runs** but the intent (one INSERT, 2 s at most), so a
  slow or hostile source can't hold our connections or locks. A source failure (COMMIT included)
  books nothing.
- **Bounded.** Every transaction of ours and every source transaction opens with a parameterless
  statement that arms its limits (postgres.js sends a statement with parameters in two halves,
  and the limits must hold before any that is). `db.transaction` itself does so for every
  transaction of ours, better-auth's included (`packages/db/src/drizzle-client.ts`,
  `session-limits.ts`): a 10 s idle limit (its longest wait is a managed table's DDL on another
  connection), `tcp_user_timeout` and keepalives (a peer that is gone ends it in seconds), so an
  orphan whose client died behind a proxy that keeps the server's side open (deleting an object,
  say, with the object's row locked) blocks the object's writes for at most those 10 s, not
  until TCP gives up. Bookkeeping attempts then arm read committed with 250 ms lock waits, statement and 2 s idle
  limits; source transactions arm a lock timeout of at most 5 s, a 5 s idle limit and the same
  keepalives. Each has a client deadline (5 s per booking attempt), past which nothing more is
  sent, the COMMIT included. One abandoned or cut off is ended on the server from a dedicated
  connection. At most 6 attempts are open per process (the app pool has 10), 2 per workspace,
  handed out round-robin; they lock the organization, object and attribute rows first, then
  advisory keys of their own workspace, so one workspace's contention only takes its own share,
  and a waiting workspace is served within one rotation of short holds. One write sets at most
  10,000 overlay cells and records an intent of at most 4 MiB (more is refused before anything is
  written). The app pool keeps postgres.js's default pipelining: a connection whose path went
  dead mid-query can hold the queries queued behind it until TCP gives up. Lowering
  `max_pipeline` would bound that, but postgres.js then fails to reserve connections for
  transactions under load and loses writes.
- **Every writer of cells takes the record keys first.** A run releasing its cells (`setCells`
  with `onlyIfStatus`) takes the same advisory keys in the same order, so it waits for a write of
  those cells instead of deadlocking with it on the rows, and is retried within the budget like a
  booking. It names cells by the ids the run marked them with, which it looks up on the source
  when it answers ("03" is record 3) and uses as given when it doesn't, so a run whose source
  failed still releases what it marked.
- **What a customer database must allow.** Writes on a `read_write` source need EXECUTE on
  `pg_advisory_xact_lock(bigint)`, `pg_advisory_xact_lock_shared(bigint)`, `txid_current()` and
  `txid_status(bigint)` (granted to PUBLIC by default). A `read_only` source needs EXECUTE on
  `pg_advisory_xact_lock_shared(bigint)` alone, for the proves behind its overlay values and
  comments. A source that refuses one fails the writes that need it before any work (FORBIDDEN,
  naming it and the grant), and its connection test lists it; reads need none of them. Telling a
  failover apart reads `pg_control_system()`, `pg_walfile_name(pg_lsn)` and
  `pg_current_wal_insert_lsn()` (PUBLIC on PostgreSQL 12–17). PostgreSQL checks EXECUTE before a statement runs, whatever
  branch calls the function, so which of them the role can run is probed once per pool (each in
  a statement of its own) and only those are read: a role that may not run one, or a server
  without it, leaves the identity at what it can read (the endpoint for the system identifier,
  nothing for the timeline), and writes work. One revoked after the probe fails that statement
  before it did anything; it is probed again and run once more. Foreign tables are
  read-only for writes (postgres_fdw commits the remote side before the local COMMIT, so its
  outcome can't be resolved from the source); their overlay values work.
- **Outside our control, detected and handled.** A source refusing those functions (above). A
  status the source can't give (older than its commit-log horizon, another server or timeline
  answering, an id it never assigned): the intent is dropped with an error log naming the write.
  A failover or restore that loses commits starts another timeline (a promoted replica, a
  point-in-time restore) or is restored to before the write (an id it never assigned): both are
  detected as above. What isn't: a crash-consistent copy of the whole disk restored under the
  same system identifier and timeline, once the server has assigned the write's id to another
  transaction (until then `txid_status` refuses the id), and a role that can't read the identity
  functions (above). A relation whose INSERT can't be proven to make a row (a view or a table with rules, with a generated id or a
  key it rewrites) books a create that doesn't clear, announced as created even if the relation
  turned it into an update. Rows another writer puts under one id of a key the source doesn't
  enforce make that record's edits and deletes fail ("key isn't unique") until one is removed. A
  relation that can't lock rows orders its writes by the object's key alone (above). What a
  customer's trigger commits elsewhere (dblink, a foreign table behind a view) is that trigger's:
  we resolve and order the source's own transaction. An autocommit statement of ours abandoned
  between its halves behind a proxy that keeps the server's side open holds its relation lock
  until the server notices: DDL on that table waits (a push fails after its 5 s `lock_timeout`),
  record writes don't.
- **A pnpm patch to postgres.js** (`patches/postgres@3.4.9.patch`) makes a query on a closed
  connection, such as the ROLLBACK after a lost connection, reject instead of crashing the process;
  keeps a transaction whose connection was lost from sending anything more (its COMMIT or ROLLBACK
  included) on that connection once the pool has reconnected it for someone else; fails a query
  handed to a connection between its socket's error and close (a retry from a catch handler) instead
  of leaving it waiting forever; forgets an error the server sent just before it closed a connection
  (the FATAL of `pg_terminate_backend`, as when a session is ended), which would otherwise fail the
  first query of the reconnected connection; resets the row count a query that failed partway
  through its rows left, which would otherwise put the next query's rows after empty slots;
  cancels a reconnect still scheduled when a connection is ended (`end()` of a pool whose connect
  failed), so none opens after it; fails the query waiting for a connection's startup when the
  startup's own query (the array types fetch) fails, instead of leaving a rejection nobody handles
  to end the process; and, inside a transaction, ends the first half of a statement with
  parameters with Sync instead of Flush, so a backend whose client vanished between the halves
  waits idle in transaction, where its idle timeout ends it (autocommit keeps Flush: a pooler in
  transaction mode may hand an ended implicit transaction to another client). CI installs with
  `--frozen-lockfile`, which fails when the patch no longer applies. Drop it after an upgrade
  that fixes this upstream.

### Attribute types

The core types are a plugin's, on the same registry other plugins' types use
(`packages/service/src/crm/field-types.ts`): `core-fields` declares each in its manifest (storage,
filter variant, `sortable`, `offered`), binds its config and value on the server (`server.ts`) and
its editor, cell and format in the app (`app/bindings.tsx`). References and select options stay
record-service semantics: foreign keys, labels, related records, `REFERENCE_OPERATORS` and enum
import belong to the record service, whatever a type declares.

| Type               | Managed column                   | Grid cell             | Filter variant                            |
| ------------------ | -------------------------------- | --------------------- | ----------------------------------------- |
| `text`             | `text`                           | short-text            | text                                      |
| `long_text`        | `text`                           | long-text             | text                                      |
| `number`           | `numeric`                        | number                | number                                    |
| `currency`         | `numeric` (+`config.currency`)   | number                | number                                    |
| `rating`           | `smallint` (1–max, 5 default)    | number                | number                                    |
| `checkbox`         | `boolean`                        | checkbox              | boolean                                   |
| `date`             | `date`                           | date                  | date                                      |
| `timestamp`        | `timestamptz`                    | date (with time)      | date                                      |
| `select`           | `text` (+`config.options`)       | select                | select                                    |
| `multi_select`     | `text[]`                         | multi-select          | multiSelect (array overlap)               |
| `email` / `phone`  | `text`                           | short-text            | text                                      |
| `url`              | `text`                           | url                   | text                                      |
| `record_reference` | `uuid` + FK (`config.reference`) | relation chip         | none + record ids (`REFERENCE_OPERATORS`) |
| `json`             | `jsonb`                          | long-text (JSON text) | none                                      |

`json` and `record_reference` don't sort (`sortable: false`), and a saved view drops a sort on one
(`sanitizeViewConfig`). The field picker and templates leave `json` out (`offered: false`): a JSON
field comes from an imported `jsonb` column.

Plugin types are namespaced: `ai-enrich/ai` is an overlay attribute whose `config.plugin` carries
the prompt, output type and grounding. Its values are checked against the output type, whoever
writes them. A person can set one by hand: they become its provenance, and running the field again
replaces the value. When one AI value no longer fits its field, only that cell is marked failed
with the reason, its old value kept, and the fill carries on; cells of a field deleted mid-run are
skipped. The evidence panel has only been run end to end on a
value set by hand, not on a model's.

Introspection maps Postgres types onto these (`packages/service/src/datasource/postgres/type-map.ts`);
single-column foreign keys between imported tables become `record_reference` attributes; enums and
`CHECK (c IN (...))` become `select`.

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

The compiler (`datasource/postgres/compile.ts`, `compile-filter.ts`) only emits identifiers that
exist in the object's metadata (quoted by our own `quoteIdent`, never postgres.js `sql(name)`),
binds every value as a `$n::cast` parameter, escapes LIKE wildcards, treats
`ne/notInArray/notILike` as NULL-inclusive, and does date math with half-open ranges in the
query's time zone: `records.list` takes an IANA `timeZone` (the grid sends the viewer's; default
UTC, as for agents that send none). `isRelativeToToday` matches one unit window (`"-7 days"` is
that single day; "the last 7 days" is `isBetween`).
Which operators an attribute takes is its field type's filter variant (`OPERATORS_BY_VARIANT`); a
reference takes equality with the ids of records it points at (`REFERENCE_OPERATORS`), and a
select with options only their values (the contract's `crm/filter-conditions.ts`). Anything else
is a BAD_REQUEST saying what it takes; a saved view drops what its attribute no longer takes (an
option removed, a type changed upstream) instead of failing (`sanitizeViewConfig`, which the
grid's unsaved draft goes through too).
Overlay conditions are evaluated in our database first and pushed down as `pk = ANY($n)` (capped
at 5,000 keys). Overlay attributes are not sortable in v1, nor are JSON and reference fields
(`isSortable`, `crm/capabilities.ts`). Paging is keyset (`(sort cols…, pk)`, opaque base64url
cursor), limit ≤ 200. An object without a key pages by offset, up to 100,000 rows in: it orders by
its sorts, then by each selected column's text (`COLLATE "C"`, where no two different texts compare
equal), so every page sees one order, and that order is part of the cursor.

`records.list` takes a `group` (`{ attributeId, value }`): the records holding that option of a
select field, or, for `null`, those holding none of its options. It applies on top of the filter
and is counted with it; any other field type is a BAD_REQUEST. A board's columns read through it.

Only the first page is counted: `total` is `{ count, exact }` there and null on the pages a cursor
continues. A count is the `reltuples` estimate without a filter, and capped (`10,000+`) with one.
It has 5 s of its own: a count out of time is `total: null`, not a failed page.
`packages/service/src/deadline.ts` (`withDeadline`) is how the app stops waiting for work past its
budget.

### Views

A view is one way to show an object's records. Its `type` is `table` (`core-views`) or a plugin's
(`kanban/board`). `config` holds what every type shares (columns, filter, sorts, row height) and,
in `options[type]`, each type's own options (`crm/view-schema.ts`). Those stay when a view changes
type, so a board changed to a table and back keeps its options. A type's options may require
fields: a board's `groupBy` names its select field, which `views.create` and a type switch must
supply. `workspace_describe` lists the view types on, with their options, for agents.

A view's `typeState` says whether its type can show: `available`, `plugin_off` or `unknown`. A view
of an off or unknown type still reads and renames, but nothing can be made or switched to that
type: the refusal names the plugin to turn on.

A view is shared, or personal to `owner_user_id`. Only its owner sees a personal view, and it goes
with their membership. Every object keeps a shared view: the last one can't be deleted or made
personal. `views.reorder` takes every view the caller sees, and other members' personal views keep
their positions; a list that changed since it was read is a BAD_REQUEST with
`data.reason: "list-changed"`.

A privacy change, a view's delete and a reorder take their locks in one order, parents before
children: the workspace's row, the object's row, the object's shared views by id
(`lockSharedViews`, `crm/views.ts`), the caller's `member` row, then the caller's personal views. A
delete decides whether the view is the last shared one on the row as it stands under those locks.

- **The workspace's row** is the one `lockTeam` locks, taken here `FOR KEY SHARE`, as bookkeeping
  does: of what locks it, only the workspace's delete conflicts. That delete waits there before its
  cascade holds a child, and once it has begun these writers wait there holding nothing. Team
  changes, and writers of other objects, aren't held up.
- **The object's row**, `FOR NO KEY UPDATE`, runs these writers one at a time per object, and one
  at a time with the object's delete, which takes that row first too (and not the workspace's, so
  it is ordered against them, not against the workspace's delete). It is what orders them: a
  privacy change rewrites which views are shared, so no order of the views alone holds between a
  writer that listed them before it and one that listed them after. New views and record
  bookkeeping, which only reference the object, aren't held up.
- **The `member` row**, `FOR KEY SHARE`, is taken by a reorder (`lockMembership`) and by the foreign
  key of a view made personal, both after the shared views. Ending a membership locks the
  workspace's row and deletes the `member` row, and its cascade then takes the person's views. So a
  reorder and the end of its caller's membership run one after the other: its `UPDATE` reaches the
  personal views in its plan's order and the cascade in that of `view_owner_idx`, and no sort makes
  those agree.

A rename or a config change locks only its view's row, and waits for nothing while it holds it.

The records page (`components/records/object-view.tsx`) frames every view type. It hands the type's
component `ViewTypeProps`: `Header` (the page header and view switcher), `Toolbar` (search, filter,
sort, notices, runs), `Original` (the table, bound to the same props), the object and its
attributes, the query, `config` with `onConfigChange` (an updater), and `options` with
`onOptionsChange` (`options` is null when the stored ones don't parse). A type that is off, unknown
or crashes falls back to the table, with a notice. Every view type binds eagerly (`Component`, the
only binding the SDK takes for one): `Header` puts the page's tabs inside the type, and a change
from above that reaches a type whose code is still loading would swap its server HTML for a
skeleton, tabs and all.

A board's columns are its select field's options, plus a `No <field>` column. Each reads
`records.list` with `group`, on top of the view's filter, and pages on its own. Moving a card sets
the field. A card moved past a column's loaded cards shows up after Load more. Each card shows once
(`cardsOf`), titled by the contract's `recordTitle`.

## Data sources

```
packages/service/src/crypto/
  secret-box.ts            AES-256-GCM envelopes under one key: DATA_ENCRYPTION_KEY when set,
                           else HKDF(BETTER_AUTH_SECRET)
  derive-secret.ts         HKDF helpers for derived keys (agent tokens, run engine)
packages/contract/src/data-source/
  kind.ts                  what a kind declares: capabilities, connection schema, credentials
  kinds.ts, kinds/*        the shipped kinds (DATA_SOURCE_KINDS), and a stored connection split
                           from and rejoined to its kind (storedPartsOf, connectionOfStored)
packages/service/src/datasource/
  source.ts                the neutral seam to a source: SourceReader (test, introspect, list,
                           count, checkKey, getMany, matchIds), ObjectBinding, SourceTypeMap
  handle.ts                SourceHandle: an opened source's reader, writer and commit checks
  record-id.ts             canonical record ids (single key value, or JSON array for composites)
  kinds/                   each kind's server side, by id (open, typeMap, ddl; evict and
                           testConnection for a kind people connect, release for one they don't)
  postgres/connect.ts      host parsing, SSRF guard (private ranges and our own login blocked
                           unless DATA_SOURCE_ALLOW_PRIVATE_HOSTS), pinned IP + verified TLS name
  postgres/open.ts         opens an external or a managed source on its pool
  postgres/pool-cache.ts   LRU of postgres.js pools keyed by dataSourceId:secretVersion
  postgres/introspect.ts   pg_catalog introspection (tables, columns, keys, FKs, enums, CHECK lists)
  postgres/type-map.ts     pg type → column kind, allowlisted cast and attribute type
  postgres/binding.ts      every identifier checked against the ObjectBinding
  postgres/compile*.ts, cursor.ts  filters, sorts, search, keyset cursors → parameterized SQL
  postgres/normalize.ts    text ↔ JSON values per column kind
  postgres/transaction.ts  one transaction per operation: a parameterless first statement setting
                           its timeouts (READ ONLY for read_only sources and proves), taking the
                           object's advisory key and, for a write, its transaction id; a
                           client-side deadline; one abandoned or cut off is ended on the server
  postgres/outcome.ts      a lost COMMIT's outcome: the session ended, then txid_status polled
                           on a dedicated connection (`resolveCommit`)
  postgres/reader.ts       SourceReader on Postgres
  postgres/writer.ts       PostgresWriter: proveRecords, insert, updateMany, delete: updates and
                           deletes lock their rows in key order first (so they never deadlock on
                           them), writes check deferred constraints before COMMIT, and one the
                           server ends to break a deadlock runs once more
  managed/schema-manager.ts  DDL for managed sources: CREATE SCHEMA ws_<…>, CREATE TABLE per
                           object, ALTER TABLE ADD/DROP COLUMN per attribute, advisory-locked
  conformance/             what every kind's SourceReader must answer
```

- **Kinds.** A data source's kind is a plugin contribution: `managed-source` contributes `managed`,
  `postgres-source` contributes `postgres`. The declaration is in the contract, since clients read
  it too (`DataSourceKindDeclaration`, `DATA_SOURCE_KINDS`): `capabilities.ddl` (dataembed owns the
  tables, or imports them), `connect` (its credentials; null when dataembed makes the source) and
  `connection` (its settings' schema). The kind's server side, in `datasource/kinds/`, opens
  sources through `postgres/open.ts`; a lint fence keeps network and driver imports out of `kinds/`,
  so host checks, TLS and pinning can't be bypassed. `openSource(row)` (`crm/sources.ts`) opens any
  row, so the CRM names no kind. A source's settings are stored in `data_source.connection` without
  `kind`, never a secret, and parsed by the kind's schema on every read; its credentials are sealed
  in `secrets`. Reads go through the neutral `SourceReader`. Every shipped kind is Postgres, so
  writes go through `PostgresWriter`, whose intent hook and transaction ids are Postgres'.
- **Other engines.** Postgres is the only engine, by choice. A new one is a new kind: its
  declaration in the contract, its server in `datasource/kinds/`, a `SourceReader` that passes the
  conformance suite, and a plugin's app binding. The write side isn't neutral yet: `SourceHandle`
  types `writer` and `commitChecks` as Postgres', and a read-only source still goes through
  `writer.proveRecords` for its overlay values and comments, so a kind on another engine widens
  that seam first. A read-only Snowflake kind is designed and not built: the SQL API,
  server-generated key pairs, overlay-only edits and cost controls
  (https://claude.ai/artifact/Guq4zkGS3T3wimyVnV42RD, which only the owner can open).
- **Pages.** The web's data-source pages name no kind (`apps/web/src/components/data-sources/`: the
  list, the detail page, `ConnectSourceDialog`, the table picker). A kind's app binding brings what
  differs: `ConnectionForm` (the dialog's body, inside a `ContributionBoundary`),
  `ConnectionDetails` and `summarize`.
- **Managed** (`kind: managed`): every workspace gets one as it is made (`crm/bootstrap.ts`, in
  the transaction that creates the workspace) — a schema `ws_<…>` (named from the workspace id)
  in our own Postgres, with its templates' objects created as real tables. Creating objects and
  attributes runs DDL. It uses the same Postgres reader and writer as a connected database, on our
  own database, so the code path is the same; its tables are plain Postgres tables
  (`pg_dump -n ws_<…>` copies them). Every workspace's managed source shares one pool of 4
  connections, of which one workspace holds at most 2 at once, handed out round-robin
  (`datasource/kinds/managed.ts`): one workspace's bulk writes queue on its own share instead of
  holding up everyone's records. A transaction that waits more than 10 s for its share fails as a
  timeout before it writes anything.
- **Postgres** (`kind: postgres`): the user's database. Connect → test → introspect → pick tables
  → objects + attributes are created from the snapshot. Read-only by default, which still needs
  one grant (`pg_advisory_xact_lock_shared(bigint)`, see [Records](#records)). New attributes on
  these objects are overlay-only; DDL never runs against a customer database. A new connection
  (host, port, database, username, TLS) goes through `dataSources.updateConnection` with its
  password, tested before it is saved, so a stored password never reaches a host it wasn't
  entered for; `dataSources.update` changes only the name, schemas and access mode.
- **TLS.** `sslMode` is `verify-full` (shown as Verify) or `disable` (Off). Verify checks the
  certificate chain and the host name, against the system CAs, or against `ca` alone when one is
  set (PEM, for a private CA). Off sends everything in the clear and is refused in production.
- **What dataembed stores.** Of a connected source: its connection settings, its sealed password
  and its tables' metadata (objects, fields, a row estimate). Its rows stay there, and every read
  goes to the source. Our database holds the app-only data: views, layouts, overlay values with
  their provenance, and the activity log. That log is where source values can reach us: a write
  made through dataembed records the before and after of the fields it changed. The copilot's
  session history is the other: rows it reads are tool results, which eve keeps.
- **Conformance.** `datasource/conformance/` is what any `SourceReader` must answer: one dataset
  and its list, filter and refusal cases. A kind runs it from a test of its own
  (`postgres/conformance.test.ts`).
- **Encryption key.** Passwords, plugin secrets and BYO model keys are AES-256-GCM envelopes with
  the row identity as additional data, under one key: `DATA_ENCRYPTION_KEY` when set, else one
  derived from `BETTER_AUTH_SECRET`. Set `DATA_ENCRYPTION_KEY` in production, from the start:
  envelopes sealed with any other key (the derived one, before it was set; an older one) don't
  open, and their secrets have to be entered again (a data source asks for its password).
  GitHub's access token is apart: better-auth encrypts it under `BETTER_AUTH_SECRET`
  (`account.encryptOAuthTokens`), and nothing reads it after sign-in.

## Plugins

Every feature ships as a plugin. First-party plugins are workspace packages compiled into the app
and turned on per workspace: no runtime install, no third-party code in-process. A plugin is three
entries from `@repo/plugin-sdk` (`apps/web/content/docs/plugins.mdx` walks through writing one):

```ts
// plugins/<id>/src/manifest.ts — client-safe: what the plugin is and what it contributes
export const manifest = definePluginManifest({
  id: "ai-enrich", name: "AI fields", description, icon: "sparkles", category: "ai",
  tier: "default",                    // or "core": always on
  requiresAi: true,                   // or requiresAnySecret: ["exaApiKey", …]
  settings: z.object({ maxResults: z.number().default(25).meta({ title: "Max results" }) }),
  secrets: {},                        // { exaApiKey: { label, env: "EXA_API_KEY" } }
  contributes: {                      // also viewTypes, templates, dataSourceKinds
    fieldTypes: [{ id: "ai", label: "AI", description, icon, filterVariant: "text",
                   config: aiConfigSchema, cellAction: "run-cells", storage: "overlay" }],
    panels: [{ id: "evidence", slot: "record.tabs", title, description, icon,
               when: { attributeTypes: ["ai-enrich/ai"] } }],
  },
});

// plugins/<id>/src/server.ts — server only
export default definePluginServer(manifest, (api) => {
  api.fieldTypes.bind("ai", { value: (config) => valueSchemaOf(config) });
  api.templates.bind("sales", { objects });
  api.actions.register({ id: "run-column", target: "attribute", title, description, icon,
                         input: z.object({...}), destructive?, agent?,
                         requires?: ["insert" | "update" | "delete"],  // object capabilities
                         execute: async ({ ctx, input, target }) =>
                           ({ kind: "run", run: await ctx.runs.start({ jobId, input, title }) }) });
  api.jobs.register({ id: "fill", input, state,
                      step: async ({ ctx, input, run, state }) => ({ state, progress, done }),
                      onAbandon?: async ({ ctx, input, state, outcome, error, lastStepFailed }) =>
                        { /* release what the run holds */ } });
  api.events.on("record.created", async ({ ctx, event }) => { ... });  // at least once: event.eventId
  api.instructions.contribute(async ({ ctx }) => "...");
  api.status.check(async ({ ctx }) => ({ ready, message }));
});

// plugins/<id>/src/app.tsx — client: a binding for every UI contribution, or it doesn't compile
export default definePluginApp(manifest, {
  fieldTypes: { ai: { Cell, ConfigForm, Editor, grid: { defaultWidth: 220 }, validateConfig } },
  panels: { evidence: { load: async () => (await import("./evidence-panel")).EvidencePanel } },
  actionForms: { "run-column": Form },     // optional; default is a schema-driven form
});
```

**Contributions are data.** They are declared in the manifest and bound by the typed server and
app entries, not registered from client code as in bb: the server resolves layouts from them, and
agents discover them without running UI code.

**Ids.** A contribution's full id is `<pluginId>/<localId>` (`ai-enrich/ai`, `kanban/board`,
`core-record/fields`). A core plugin's field types, view types and data-source kinds are bare
(`text`, `table`, `postgres`): they are stored in `attribute.type`, `view.type` and
`data_source.kind`, so they never change (`contributionId`).

**Tiers and state.** A `core` plugin is always on: turning one off is refused. A `default` plugin
is on until an admin turns it off. `plugin_installation.enabled` stays null until then, and the
plugin follows its tier (`followsDefault`). `PluginInfo.state` is `enabled`, `disabled`,
`needs_configuration` or `unavailable`, and `stateMessage` says why: the first of `requiresAi`,
`requiresAnySecret`, `api.status.check` and `requiresEve` that isn't met. Readiness never decides
availability: a plugin that needs configuration keeps its sections, and they say what is missing.
`unavailable` lacks nothing to set up: a check that failed, or eve not answering. Its actions stay
listed, and running one answers SERVICE_UNAVAILABLE.

**Settings.** `settings` is a zod object, every key defaulted or optional and titled with `.meta`.
The settings page renders a form from its JSON Schema. Reads parse key by key, so a stored value
that no longer fits falls back to its default without losing the others. Writes are validated with
the same schema, refuse an undeclared key, and `null` resets a key.

**Bindings.** `definePluginApp` takes one map per contribution kind, exhaustive by type: a
contribution without a binding doesn't compile. A component binds as `{ Component }`, in the page's
bundle, or a panel as `{ load }`, loaded on its first render and out of it (the copilot's dock, the
evidence panel). `ContributionBoundary` (`apps/web/src/plugins/contribution-boundary.tsx`) wraps
each one: a crash shows `<title> couldn't load · Retry` in its place and the page stays, a lazy one
shows a skeleton, and one this build doesn't know (deploy skew) shows as unknown.

**The host.** Plugin components reach the app through `useHost()`, stable per workspace: `orpc`,
`components` (`FieldInput`, `FieldValue`, `Link`, `NavLink`, `RecordLink`, `TimeAgo`), `fields`
(`format`, `type`), `navigate`, `createObject`, `showError`, `readsRefreshed`, `applyAgentCalls`
and `slug`. What changes where it renders comes from hooks: `useWorkspaceRole`, `useMayCall`,
`useMayCallOnceKnown`, `usePageContext`.

`PluginContext` (handed to every execute/step/handler) is workspace-scoped: `workspace`, `actor`,
`settings`, `secrets.get(key)` (falls back to the declared env var), `records` (the record
service; `setCells({ object, cells, onlyIfStatus? })` writes plugin cells, and with
`onlyIfStatus` only those whose stored status still matches, atomically, and answers `{ written }`,
the cells it stored (not one a write ordered later already replaced); a value is checked against
the field as it is now, not the step's memo, and a refusal is BAD_REQUEST with
`attributeErrorData`), `objects`,
`ai.model()` / `ai.modelId()` (the workspace's model, BYO key or gateway; null when AI isn't
configured), `web.fetchPage(url)` (SSRF-guarded page fetch → text), `kv`,
`runs.start({ jobId, input, title, key? })` (`key`: a run this plugin already started with it is
returned, nothing new starts), `log`, `signal`.

**Authority.** A plugin's writes are recorded as the plugin (`actor.type: "plugin"`). An action
keeps the scopes of the caller who invoked it (a person, the copilot, or an API key
over MCP or `/api/v1`), and so does any run it starts. Event handlers are different: enabling a
plugin authorizes its automations, so a handler — and every run it starts — acts with all of the
workspace's scopes, whatever key or agent caused the event (a record created by a records-only
key still gets its AI attributes filled). A plugin never hears events its own writes caused.
Record events come from the booking that recorded the write (see Records: at least once, one per
record, with the activity event's id as `eventId`, never about a record that is gone), so a
handler does its work once per `eventId` (ai-enrich's auto-run starts its run with that key);
`attribute.created` is announced once, right after the field is created (at most once). A run
releasing its cells names them by the ids it marked them with, looked up on the source when it
answers.

Plugin app entries render inside the app; Tailwind finds their classes through the `@source`
line for `plugins/*/src` in `apps/web/src/app/styles/globals.css` (the datagrid's come with
`@repo/datagrid/styles.css`, which it imports), so a new plugin under `plugins/` needs no style
wiring.

Actions are the unit of capability: they appear in the grid (object toolbar, row/bulk menus,
column menus by `target`), to the copilot and MCP clients through `plugins_list_actions` /
`plugins_run_action` (agents get only the actions a plugin offers them, `agent`), and via
`plugins.runAction` on `/api/v1`. Inputs are zod; UIs render a schema-driven form unless the app
entry supplies one. The copilot asks the person before running any action: each may change
records or reach outside the workspace (a web search sends its query to a provider). A quick
action gets 40 s; past that it fails saying it may have partly run. An action's `requires` names the object capabilities it needs (`insert`, `update`, `delete`): it is
hidden on, and refused for, objects without them. Long work returns a `run` driven by the **run
engine** (`packages/service/src/runs`): a DB lease + heartbeat, steps executed in `after()` with
a time budget, re-kicked by the workspace's maintenance tick once its lease is stale (on every
request of the workspace and every plugin context, at most every 30 s; at once when someone
cancels it), cooperatively cancellable. A normal cancel is the step's job: it sees
`run.isCancelled()`, releases what the run holds and returns, and `onAbandon` isn't called. A run
the engine ends without a step that settled it gets the job's `onAbandon` once, best effort:

- a cancel that came while a step was failing, or a throwing clean-up step of a run cancelled
  before it started (`outcome: "cancelled"`);
- retries exhausted, or at once for a permanent failure (`failed`, with the run's error);
- the plugin turned off, or the starter (a person, an API key or a connected app) losing
  access (`failed`, with that reason).

Its saved `state` may be a step behind and other runs may hold the same cells, so jobs release
with `setCells({ onlyIfStatus: ["queued", "running"] })`, and look for work started but not
saved only when `lastStepFailed`: true when the run ended after a step that threw, even if that
step's retry was then refused.

**Registries.** `packages/bundled-plugins` is the composition root: `BUNDLED_MANIFESTS` (its order
is the last tie-break between sections), `BUNDLED_SERVERS` and `BUNDLED_APPS`, the last two
`satisfies Record<…>` over the bundled ids, so a plugin missing from one doesn't compile.
`createPluginRegistry` (`packages/service/src/plugins/registry.ts`) builds the server's registry:
pure, strict and frozen. It fails with a `PluginLoadError` for what the compiler can't see, by code:
`invalid_manifest`, `bad_settings_schema`, `bad_options_schema`, `duplicate_id`, `core_only`,
`unbound_contribution`, `undeclared_binding`, `unknown_action`, `unknown_field_type`, `bad_template`.
Slots, icons, where a `when` may go and the secrets `requiresAnySecret` names are typed, so those
are compile errors. `createAppRegistry` (`apps/web/src/plugins/registry.ts`) is the browser's and
never throws; `registry.test.ts` holds its bindings to the manifests.

**Templates.** A template is the objects, fields, views and sample rows a new workspace starts with.
The manifest declares what its card shows (`id`, `title`, `description`, its `objects`' slugs). The
server binds the body (`api.templates.bind`), so sample rows never ship to a browser.
`validateTemplates` (`crm/templates.ts`) refuses a bad one at load (`bad_template`): among others,
two objects of one name or two fields of one label, ignoring case, a field labelled like a system
column (Record ID, Created, Updated), and an object name two templates share.

**Icons.** `icon` takes a name from the curated set in `@repo/contract/icon` (`ICON_NAMES`; objects
pick from `OBJECT_ICON_NAMES`). It is a type, so an unknown icon doesn't compile.

**Events, not hooks.** Events are announcements after the commit (`plugins/events.ts`): a listener
can't veto or change a write, and one that throws is logged and ignored. Pre-write hooks aren't in
v1. `events.ts` imports the dispatch on the first event, the one late-bound edge: the services emit
there and can't import the runtime, which builds on them.

**Instructions, no skills.** Agent guidance goes through `api.instructions.contribute` only. It is
assembled per workspace at request time: only plugins that are on contribute, and a contribution
reads that workspace's settings. A static skills directory would say the same to every tenant, and
MCP declares `listChanged: false`, so skills as MCP resources would need change notifications first.

**Bundled plugins.**

| Plugin                 | Name                 | Tier    | Contributes                                                           |
| ---------------------- | -------------------- | ------- | --------------------------------------------------------------------- |
| `core-fields`          | Field types          | core    | the core field types                                                  |
| `core-views`           | Table view           | core    | the `table` view type, bound in `apps/web/src/plugins/core-views.tsx` |
| `core-record`          | Record page          | core    | `fields`, `related` in `record.aside`; `activity` in `record.tabs`    |
| `core-home`            | Home                 | core    | `objects`, `get-started`, `activity` in `home.main`                   |
| `core-nav`             | Sidebar              | core    | `home`, `objects`, `settings` in `shell.sidebar`                      |
| `managed-source`       | Workspace database   | core    | the `managed` data-source kind                                        |
| `postgres-source`      | PostgreSQL           | core    | the `postgres` data-source kind                                       |
| `crm-starter`          | Starter objects      | core    | the `sales` template                                                  |
| `kanban`               | Board views          | default | the `board` view type                                                 |
| `copilot`              | Copilot              | default | `dock` in `shell.aside`                                               |
| `ai-enrich`            | AI fields            | default | the `ai` field type; `evidence` in `record.tabs`, offered not placed  |
| `web-search`           | Web search           | default | the Find records and web search actions                               |
| `copilot-instructions` | Copilot instructions | default | the workspace's notes for agents                                      |

**Trust and boundaries.** First-party plugins are trusted code. Third-party ones come later, as
remote apps or sandboxed iframes, never in-process: this is a hosted multi-tenant app. The boundary
keeps first-party plugins honest: `pluginBoundary` in `oxlint.config.ts` bars `@repo/service`,
`@repo/db`, `@repo/bundled-plugins`, other plugins, `@/…`, `next` and oRPC's client, and
`packages/bundled-plugins/src/boundaries.test.ts` holds a plugin to an allowed list of dependencies
at catalog versions and to one raw call, `host.orpc.agent.token.call`.

## Layouts and slots

A page's sections are panels plugins contribute, placed in slots. Where each goes, whether it shows
and its options are a layout: the defaults manifests declare, plus what people and agents change.
The catalog is closed (`SLOTS`, `packages/contract/src/plugin/slots.ts`), and a slot ships only when
a core plugin fills it:

| Slot            | Surface | Cardinality | Title          | What it holds                                                                                                                 |
| --------------- | ------- | ----------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `shell.sidebar` | shell   | additive    | Sidebar        | Sections of the workspace sidebar, top to bottom.                                                                             |
| `shell.aside`   | shell   | exclusive   | Side panel     | The panel docked on the right of every page, opened from the page header (⌘J): the first shown section; hide it to have none. |
| `home.main`     | home    | additive    | Home           | Sections of the workspace home page, top to bottom.                                                                           |
| `record.aside`  | record  | additive    | Record sidebar | Sections in the record page's left column, under its title.                                                                   |
| `record.tabs`   | record  | additive    | Record tabs    | The record page's tabs, left to right; the first shown opens by default.                                                      |

An additive slot shows every shown section, in order. An exclusive slot shows only its first shown
section, its occupant.

- **Surfaces and layers.** `shell` and `home` have one layout per workspace, `record` one per object
  with a key. Each has two layers: everyone's, and each member's own (`me`, "Just me" in the app).
  A layout resolves defaults → everyone → me (`resolveLayout`, in the contract). It is pure, so the
  server, edit mode's preview and the copilot's approval card compute the same arrangement.
- **Delta documents.** A layer stores only its changes:
  `LayoutDoc { items: { <id>: { hidden?, options?, slot? } }, order: { <slot>: ids } }`. A section
  nobody touched isn't in it, so a new panel appears where its manifest puts it. A panel declared
  without a default place is offered ("Add section"), not placed, and sorts at 100. Options name
  fields through `attributeRef`: stored by id, presented by slug. A stored document that doesn't
  parse reads as empty, logged once.
- **Diagnostics.** A contribution's state is `available`, `plugin_off` or `not_applicable` (its
  `when` doesn't hold on this object). What a stored layer says that can't apply is no error: it is
  reported and left in the document, so a plugin turned back on finds its sections where they were.
  `UNKNOWN_SECTION`, `PLUGIN_OFF` and `NOT_APPLICABLE` are kept, not shown; `WRONG_SLOT` is ignored;
  under `OPTIONS_INVALID` the layer below's options apply.
- **Ops.** A change is a list of ops, applied in order (`applyLayoutOps`): `hide`, `show`, `move`
  (`before`, `after` or `slot`), `configure`, `reset` (one section, or with no id the layer). A
  refused op is named (`ops[2] (move): …`, BAD_REQUEST). A section moves only between additive slots
  of one surface, so its context type never changes. At most 50 ops a call, 100 sections a document
  and 16,000 characters of options a section.
- **Revisions.** A write names the revision it read; a stale one is CONFLICT with
  `data.reason: "layout-changed"`. A write that changes nothing writes nothing. Every save is a new
  revision of its layer, with what it did and who did it, and the last 50 are kept. A reset is an
  op, so a new revision too. A restore writes an old document as a new revision; one no longer kept
  is NOT_FOUND.
- **Access.** Reads need `schema:read`, writes `schema:write`, so a records-only key can't customize.
  Any member may write either layer. `me` is the acted-for person's: FORBIDDEN for a credential
  acting for none. A record layout needs an object with a key (else BAD_REQUEST).
- **Tables.** `layout` is one row per layer, unique on `(organization_id, surface, object_id,
  user_id)` `NULLS NOT DISTINCT`, so the null object (shell, home) and the null user (everyone)
  count as values: PostgreSQL 15+. Its rows go with their object and their member.
- **The side panel.** `shell.aside` has no `Original`: its occupant is its first shown section, and
  hiding that shows none. Edit mode's "Show side panel" switch hides every section placed there, or
  shows the first candidate by default order. It is part of the draft, so it applies on Save, to the
  layer the toolbar names. The copilot's dock is the only candidate today. A second one would add a
  typed preference, `LayoutDoc.choices`, with no backfill.
- **View types aren't slots.** A view's type picks its renderer. See [Views](#views).
- **Edit mode** (`apps/web/src/components/layout/`). `useLayoutEditor` keeps a draft of ops over
  what it read, previewed through the contract's own resolver. The toolbar offers "Apply to" (Just
  me by default, or Everyone), Undo, History, Reset, Cancel and Save. One edit mode runs at a time
  across the app, the sidebar's and the page's (`edit-mode-store.ts`); Customize is disabled
  meanwhile, and a draft shown again while another holds it offers only Cancel until that one ends.
  `CustomizeButton` shows from `md` up, to whoever may call `layouts.update`; below `md`
  the toolbar only offers Cancel. Reset and `CustomizedChip` ("Customized for you · Reset") save at
  once. A conflict keeps the draft and says so. Escape leaves edit mode, unless a dialog, menu or
  listbox has the key, or the side panel does. The tabs slot edits as a row of chips
  (`editLayoutOf`).
- **Agents.** `layouts_get`, `layouts_history`, `layouts_update` and `layouts_restore` take the same
  ops and refuse the same way. The copilot's approval card shows a layout change as Before → After
  (`plugins/copilot/src/layout-diff.ts`). On a real model's run that card shows Before and After
  correctly, and the stored layout matches it. eve's mock can't write arrays, so the e2e never
  reaches the card, CI runs no copilot turn, and unit tests hold it there.
- **Object order isn't a layout.** `object.position` is one order for the sidebar, the home page and
  object lists, set by `objects.reorder` (`reorderObjects`, `crm/objects.ts`), which names every
  object once.

## Agents

**Agent tools** — generated from the contract, one per procedure agents may call
(`@repo/contract/agent-catalog`): `records.updateMany` is the tool `records_update_many`, titled by
its OpenAPI summary and described by its OpenAPI description (the agent description, required),
with MCP annotations from its access hints. `packages/service/src/agent-tools/registry.ts` builds
them once (input schema, JSON Schema, annotations) and filters them per caller: the acted-for
person's role now and the scopes the caller holds. The catalog has 70 tools: an owner's key with
the default scopes reaches 24 of them, an admin's with every standard scope 42. A call
(`agent-tools/call.ts`) validates the input, calls the procedure through the app router as the caller (so auth, scopes, roles,
validation and DTO projections are the router's own), and presents the result for a model
(`agent-tools/presenters.ts`): record values by slug, absolute links, runs with their log tail,
invitations with their link, agent page sizes (`records_list` at most 50). Lists, activity and
write results cut long values and name each one cut with its full length (`truncated`), so a
model never writes a cut value back; `records_get` reads a record whole (with `attributeIds` for
a wide one). Everything else passes through whole. A read over 60,000 characters is a tool
error naming the inputs that ask for less, never cut JSON; a data source with too many tables to
list is listed by name. The procedures only people may call (the copilot's threads, a
person's other workspaces and invitations, the copilot's stream token, the workspace an OAuth
sign-in connects to) are no tool, each with the `reason` agents are told. Agents arrange pages
with `layouts_get`, `layouts_update`, `layouts_history` and `layouts_restore` (see [Layouts and
slots](#layouts-and-slots)), and order objects and views with `objects_reorder` and
`views_reorder`.

**Built-in copilot** — the eve agent in `apps/web/agent`, a chat over the workspace. Its panel is
the `copilot` plugin (`plugins/copilot`), the side panel's section, loaded on its first render:

- Its tools are the same agent tools (`tools/crm.ts`, an eve dynamic resolver run at the start of
  every turn, so a promotion or demotion reaches an open thread): every tool the person's role
  allows now, with every scope. Each call goes through the router as the `copilot` principal,
  which re-reads the person's standing and role on every call and records the change as the
  Copilot's. The person approves every write and every open-world call (any plugin action, a
  connection or model test, an invitation email) before it runs; the approval card is built from
  the catalog (summary and the call's subject, destructive tools in red) and lays the input out
  whole: a row per field under a label made from its key, a record write's records each on their
  own below the fields around them (an attribute is a field), free-form JSON (`freeForm`) with its
  own keys and nulls, `writeOnly` fields masked; only `layouts_update` has a card of its own. At a
  session limit (`agent/agent.ts`) eve holds the conversation on a prompt of its own, no call: a
  card with eve's words and eve's options. The page beside the chat applies each finished write's
  effects from the same table
  the app's own mutations use (`orpc/mutation-effects.ts`, see [The web app's
  cache](#the-web-apps-cache); `plugins/copilot/src/copilot-writes.ts`, through the host's
  `applyAgentCalls`), and opens the app's entry (`/workspaces`) after the copilot leaves or deletes the workspace. eve's default harness
  (shell, files, web, skills, the `agent` delegation tool) is off (`defaultTools: false` in
  `agent/agent.ts`), so the CRM tools are its only tools. eve's self-modification subagent is a
  development extension: `eve dev`, which `next dev` starts, mounts it, and no build carries it.
- Auth: the server starts each thread's eve session itself with a creation token (no session yet,
  `operationId` = the thread); the browser then asks oRPC `agent.token` for a short-lived HMAC token
  `{ sub, org, thread, sid, exp }` pinned to that session and talks to `/eve/v1/*` with it as a
  bearer. The eve channel verifies it, opens only the session the token names (eve does not
  enforce session ownership itself) and only the routes of it the app uses: a message or approval,
  the stream, cancel and reset. `compact` would summarize with the session's placeholder model (a
  BYO key's model exists only per step), so it and `clear` are refused. The channel also checks
  that the person is still a member of the workspace and not banned, on every request and again
  before every model step and tool call (`copilotWorkspace`). A follow-up message marks the thread
  active.
- Turning it off: every request to the channel goes through `admitCopilotRequest`
  (`packages/service/src/agent-tools/copilot-admission.ts`), which also needs the plugin on for
  anything that starts or continues work. With it off, creating a session, a message or an
  approval and the stream are refused (403), as are `agent.token` and `agent.startThread`. Cancel
  and reset stay open, since they only stop work, and `agent.deleteThread` still retires the
  thread's session. A turn already running can change nothing more: `copilotWorkspace` refuses its
  next model step and tool call, so only a call already past that check still finishes. What
  becomes of the conversation depends on where the turn was. A refused model step fails the
  session, so it is over for good: with the copilot back on it only offers to start over. A refused
  tool call fails only that call, and the model is told; the step after it is refused in turn while
  the copilot is off, but an approved call runs inside a step already checked, so the model answers
  there and, if that ends the turn, the conversation lives. A turn parked on an approval makes no
  step: the answer is refused while the copilot is off, and once it's back on the card still stands
  and the turn carries on. A run the copilot started carries on, since a run answers to its own
  plugin.
- When eve is down: the plugin declares `requiresEve`, so reading its state (`plugins.list`,
  `plugins.get`) asks eve's health route on the app's own origin
  (`packages/service/src/agent/eve-health.ts`, for at most 3 s) and it reads `unavailable`. Settings
  pages wait on that read; a grid makes it beside its page (`usePluginCatalog`, at most once a
  minute), and `plugins.listActions` doesn't ask. eve's client retries opening a stream for about
  40 s and has no way to shorten that, so the panel reads the plugin's state whenever a conversation
  view opens, and every 10 s while it reads `unavailable`
  (`plugins/copilot/src/use-copilot-outage.ts`): the notice takes the place of the loader and the
  suggestions until eve answers. Then the suggestions return by themselves and a conversation whose
  client is still retrying reconnects; one whose client gave up waits for Try again. A 5xx from eve
  reads as that same message, as a stopped eve answers with its proxy's bare text. A workspace with
  no model reads `needs_configuration` first and eve isn't asked, so a conversation open there
  waits out the client's 40 s.
- What stays: eve has no delete route. Retiring a session, or letting it expire, leaves its stored
  data where it is, and `agent_thread`, the only link from a person to a session, goes with the
  thread, so the Privacy Policy promises no deletion of a conversation's history. Its
  `experimental.workflow.retention` setting, unset here, would drop a run's data when the run
  finishes, and a finished session's output with it.
- Page context: each message carries the page beside the chat as `currentPage`
  (`plugins/copilot/src/turn-context.ts`): its `path`, `page` (`home`, `object` or `record`), the
  `sections` showing there, the object, view and record, and the selected records (at most 30
  sections and 50 ids, with the true counts).
- Model: `ai_settings` per workspace — the AI Gateway by default, or a BYO Anthropic/OpenAI key,
  resolved per step.
- Notes the workspace's people write for agents (the Copilot instructions plugin, other plugins'
  contributions) reach the copilot and MCP clients alike, framed as context, not policy.

**Bring your own agent** — external agents (Claude, ChatGPT, Claude Code, Cursor, custom) operate
the CRM:

- `/api/mcp` — an MCP server (Streamable HTTP, stateless) serving the same tools, authenticated
  with an app connected over OAuth (`Bearer deo_…`, or `DPoP deo_…` with a proof for a token
  bound to the app's key) or a workspace API key (`Bearer de_…`). Without one it answers 401
  with a Bearer challenge naming its protected resource metadata
  (`/.well-known/oauth-protected-resource/api/mcp`) and every scope; a refused DPoP request gets
  a DPoP challenge. Built on the MCP SDK v2 (`@modelcontextprotocol/server`), it speaks both
  protocol eras and answers each with JSON: the 2026-07-28 revision (a `_meta` envelope on every
  request) through the SDK's `createMcpHandler`, and the 2025 `initialize` handshake most clients
  use today through a stateless transport. No stream stays open: a 2026-07-28
  `subscriptions/listen`, an event stream by the spec, ends right after it is acknowledged, since
  the server sends no change notifications. The body is read once, under a 4 MiB bound (413), and
  parsed once; both take it parsed. A 2026-07-28 request the SDK fails to serve (500) is logged
  with what it reported (`[mcp] a 2026-07-28 request failed (500)`); one it refuses as the
  client's mistake (4xx) isn't. Each POST gets a fresh low-level `Server` (the tool
  definitions are built once; `McpServer` would convert every schema again on each list)
  listing the tools the credential may call; the request that opens a connection (`initialize`,
  or `server/discover`) is answered with instructions generated for it: what agents can't do and
  where a person does it, the scopes it lacks and how to get them, the tools its person's current
  role holds back, and the workspace's notes.
- **OAuth for MCP** (`@better-auth/oauth-provider` + `@better-auth/cimd`, configured in
  `packages/service/src/auth/oauth.ts`): clients register themselves (RFC 7591, PKCE; loopback
  and custom-scheme callbacks are native apps) or identify with a client id metadata document,
  which verifies their domain. Tokens are opaque and hashed: access tokens last an hour and are
  for `/api/mcp` only (`/api/v1` refuses them), refresh tokens 30 days, rotating. A client that
  sends a DPoP proof (RFC 9449) to the token endpoint gets tokens bound to its key
  (`token_type: DPoP`); `/api/mcp` then takes the access token only with the DPoP scheme and a
  fresh proof of that key for the request (method, URL, the token's hash; each proof once, its id
  kept in `verification` until it expires), and a token bound to no key only as Bearer. The
  auth instance is made on its first request (`getAuth`), when the provider seeds the MCP
  resource's row (`oauth_resource`): a build touches no database.
  A grant (`oauth_consent`, `reference_id` = the workspace) is for one workspace, named in the
  authorization request itself: `workspace=<slug>` (`oauth/workspace-pick.ts`). The provider's
  authorization query passes a parameter it doesn't know through, so the pick is in the query it
  signs for the consent page and in the one the consent comes back with, and its steps read it
  from the request's state (`getOAuthProviderState`). A person with one workspace grants for it;
  a request naming none of theirs, from someone with several, stops at `/oauth/workspace`, whose
  choices start the authorization again with the same parameters and `workspace=<slug>` (a
  signed query can't take a parameter more, and `/oauth2/continue` takes none, so the pick
  enters as a new request the provider checks from the start). Nothing of it is stored on the
  session, and the workspace the person used last only preselects a choice. The grant holds the
  scopes the person ticked on `/oauth/consent`: the standard ones as asked, the admin ones
  unticked and offered only up to their role there. A guard on `/oauth2/consent` verifies the
  signed query and refuses a consent that names no scopes, grants one above the person's role in
  the workspace the query names, or is for a workspace they aren't a member of. A token acts
  for its grantor with their role now and the token's scopes the grant still holds
  (`oauth/oauth-auth.ts`); its changes are recorded as "<app> via <person>" ("(unverified)" for
  an app that registered itself). The provider's own consent and client endpoints are disabled
  (`OAUTH_PROVIDER_PATHS` classifies each of its endpoints, checked against its types, so an
  upgrade that adds or renames one fails typecheck until it is classified):
  `connectedApps.list/revoke` (Settings → AI & agents) is the one path, and revoking a grant
  deletes its tokens and revokes the keys made through it. Narrowing a grant on the consent page
  revokes the keys made through it that hold a scope it no longer has, and stops its runs that
  do. Leaving or removal revokes the
  person's grants there, a password reset all of theirs, and deleting the workspace deletes its
  grants. Registration is limited to 10 an hour and token requests to 60 a minute per address.
- `/api/v1` — the OpenAPI surface of the whole contract, with API keys; each operation carries
  its declared access (`x-dataembed-access`). `/api/orpc` is the web app's (session cookie only)
  and refuses any bearer.
- Each credential (API key or connected app) may make 300 requests a minute to `/api/mcp` and
  `/api/v1` together.
- Every write records its actor (`api_key:<name>`, `oauth:<app> via <person>`) on
  `record_event`.

**Access** — declared once per procedure, on the contract: `.meta(access({ callers, kind, role,
scope, …hints }))` (`packages/contract/src/access.ts`). One middleware enforces it
(`requireWorkspace`, or `requireSession` for the few procedures that act outside a workspace, in
`packages/service/src/orpc.ts` → `workspace/procedure-access.ts`), before input validation: the
procedure's `callers` must admit the principal (`people`: only someone signed in, with the
`reason` an agent is told), the acted-for person's role **now** must reach `role`, and the
principal must hold `scope` (people signed in and the copilot hold every scope). A procedure
without `access` is refused. The OpenAPI document (cookie-only security on `people` operations,
`x-dataembed-access`) and the web's role-aware controls (`mayCall`) read the same meta;
`workspace/access-table.json` pins the whole table, so a change to who may call what shows up in
review.

- **Scopes** (`SCOPES`): `records:read`, `records:write`, `schema:read`, `schema:write`,
  `plugins:run`, and the admin scopes `settings:manage`, `team:manage`, `credentials:manage`
  (owners and admins grant them) and `workspace:delete` (owners). New keys get `records:read`,
  `records:write` and `schema:read`; admin scopes are always opt-in.
- **No escalation.** A key or a grant gets only scopes its person's role may grant; a key made
  by an agent gets only scopes the credential it was made with holds, and is revoked with it
  (a key made with a key also expires no later than it; through every generation, in one
  statement). Secrets are `writeOnly` inputs that only
  `credentials:manage` procedures take, and no output returns them.
- **Inputs agents can write.** Objects by id or slug, attributes by id, slug or label (as names
  compare, `nameKey`: unique per object; `crm/metadata.ts` `resolveAttribute`; stored by id); data
  sources by id or name (as names compare); views, API keys and connected apps by name (or id,
  when names repeat), so an approval card shows what a person recognizes; filter values coerced
  to text, a select's checked against its option values, a reference's being record ids; config
  updates merged into what is stored (`crm/config-patch.ts`), batch `records.create` (up to 100,
  all or nothing), `runs.get` with `waitSeconds`.
- **Docs and the end-to-end run read the same catalog.** The docs' scope, tool and exclusion
  tables are rendered from `SCOPES` and `agentCatalog()` (`apps/web/src/lib/docs/catalog-tables.ts`,
  in the HTML page and in its Markdown), and `apps/web/scripts/mcp-e2e.ts` calls every tool over
  MCP, OAuth and the copilot against a dev server, failing when one goes uncalled (AGENTS.md).

## Workspaces and members

`organization`, `member` and `invitation` are better-auth's organization tables; its plugin keeps
them, and its endpoints are disabled (404), as are the admin plugin's: it stays for the ban it
enforces. Roles are `owner`, `admin` and `member`: owners and admins manage data sources, plugins,
AI settings, API keys and the team; only owners delete the workspace; everyone works with records,
views and the copilot.

- **The URL names the workspace.** Every page of one sits below its slug
  (`/<slug>/objects/companies/42`, `/<slug>/settings/members`; the paths are built by
  `@repo/contract/workspace/workspace-paths`, and a record's link by `recordHref`). A slug is made
  once, when the workspace is (`workspaceSlug(name, randomSlugSuffix())`), and a rename keeps it,
  so links stay good. It always ends in a hyphen and six base-36 characters
  (`WORKSPACE_SLUG_SOURCE`), which no top-level page of the app has (`/api`, `/auth`, `/docs`,
  `/workspaces`, `/.well-known`, `/_next`, `/eve`…), so no name is reserved:
  `app/app-segments.test.ts` reads the routes and pins it.
- **Each request resolves its workspace** (`workspace/resolve-workspace.ts`): a page from its
  `[workspace]` segment (the server calls procedures in it, `orpcIn(slug)`), and a browser's call
  from the `x-dataembed-workspace` header its page sends (the query client of each workspace's
  pages names it, `orpc/client.ts`). For someone signed in, the slug must be one of their
  workspaces (a join on `member`, every request): otherwise FORBIDDEN with
  `data.reason: "not-a-member"`, the same for a workspace that doesn't exist. A call that names
  none is BAD_REQUEST. API keys, connected apps and the copilot are bound to their own workspace
  and ignore the header. The pages gate themselves with the same check
  (`auth/require-member.ts`, `membershipBySlug`): a workspace the viewer isn't in is not found
  (`app/not-found.tsx`, with a link to their workspaces), and a call refused as not a member
  while a page is open (the person was removed) re-renders the page from the server, which then
  shows that. The gate runs behind Suspense, after the response has started streaming, so that
  page answers 200, marked `noindex`, rather than 404 (a real 404 would need a database check in
  `proxy.ts`, which only looks for the session cookie). The layout gates only someone signed in:
  signed out, the page's own gate sends them to sign in and back to that page. Two tabs can show
  two workspaces at once; nothing of one leaks into the other.
- **The session's active organization only picks where the app opens.** It is the workspace the
  person used last, written when a request acts in another one (`rememberLastUsed`, only on a
  change); `/workspaces`, where signing in lands, opens it while they still belong to it, else
  their oldest membership, else `/workspaces/new`, where they make one (`landingWorkspace`).
- **Workspaces are set up as they are made.** `createWorkspace` inserts the workspace and its
  owner and, in one transaction, sets up its managed source and every template's objects, each
  with an `All <plural>` table and the template's views (`bootstrapWorkspace`); if any of that
  fails, nothing is left (the managed schema, made on its own connection, is dropped again). Once
  it has committed, `seedWorkspace` adds the templates' sample records straight through the managed
  writer, with no activity events or announcements. A failure there is only logged: the workspace
  works without them. The one template today is `crm-starter`'s Sales (Companies, People and Deals,
  with a Pipeline board). Sign-up makes the person's first workspace in its hook; if that fails they
  are still signed in, and land on `/workspaces/new`. A workspace's pages never wait for a first
  visit to set it up.

- **Reads and changes go through oRPC** (`workspace.*`, `packages/service/src/crm/team.ts`), for
  people, the copilot and API keys alike, by each procedure's access (an agent needs
  `team:manage` for the team, `settings:manage` to rename, `workspace:delete` to delete). Members
  and invitations are named by email. Each change runs in a transaction that locks the
  workspace's row and reads the acting person's role again, so concurrent changes can't leave a
  workspace without an owner. The rules: an invitation grants admin or member, never owner, and
  never to a member's address; inviting an address again renews its pending invitation (an
  expired one is replaced, with a new link); only an owner gives, changes or takes the owner role
  and removes an owner; nobody changes their own role or removes themselves (that is leaving);
  the only owner can't leave; a member who is removed or leaves has their API keys and app grants
  revoked (the calling one included, with every key issued through them) and the workspace's
  pending invitations to them cancelled; deleting a
  workspace takes its name typed back (`confirmsWorkspaceName`), then drops its managed schema
  and closes its connected sources' pools (customer databases are untouched). Listing one's
  workspaces, creating, accepting and declining are for people signed in (`workspace: false`):
  they act outside the credential's workspace.
- **Invitations.** An invitation's link is `/invite/<id>`, valid 7 days; it is emailed when
  Resend is configured and shown on the members page either way. The email and the invite page
  name the inviter, with their address only once they verified it (anyone can sign up with
  someone else's address), and the page shows it only to the invitation's recipient, while it is
  pending. Its id accepts it, so pending invitations, ids included, are read only by owners and
  admins holding `team:manage` (`workspace.invitations`); anyone else sees an invitation only
  through its link (`workspace.invitation`, which masks the invited address).
- **A person has one membership per workspace** (a unique index on `member`): accepting an
  invitation to a workspace they already belong to is refused, and accepting one cancels the
  workspace's other pending invitations to that address.
- **Workspace names** are one line (`collapseDisplayText`): each run of whitespace, control
  characters or zero-width spaces becomes one space; invisible format characters are removed (the
  soft hyphen, direction marks, embeddings, overrides and isolates); the zero-width joiner and
  non-joiner, variation selectors and emoji tag characters are kept (scripts such as Persian and
  Sinhala, and emoji sequences, are spelled with them); and the name is NFC-normalized. The
  result is at most 60 UTF-16 code units (an emoji can count as two) and needs at least one
  visible character (`hasVisibleText`: not only joiners, variation selectors, tag characters,
  marks, whitespace or blank characters such as the Hangul fillers). Creating or renaming a
  workspace with a name that breaks either rule after that is refused (`storableWorkspaceName`).
  The name sign-up gives a person's first workspace ("Ada Lovelace's workspace") is cut to fit
  ("My workspace" when the person's name has nothing visible). Names are shown as stored.
- **Auth rate limits** are stored in Postgres, per client IP and path: sign-in 10/min, sign-up
  5/min, password-reset requests 3 per 5 min, and the other paths that check a password 5/min
  (changing or resetting it, `verify-password`); other auth paths 100/min (a few more are
  stricter). Behind a proxy the client IP comes from `AUTH_CLIENT_IP_HEADER` or
  `AUTH_TRUSTED_PROXIES`, on Vercel from its headers (`auth/client-ip.ts`). The procedures that
  send email, create workspaces, mint keys or connect to a host the input names are limited per
  person on the same counters (`rate-limit.ts`): invitations 20/min, workspaces 10/h, API keys
  20/h, connection tests, connects and reconnects 30/min together.
- **Passwords** are at least 8 characters (`PASSWORD_MIN_LENGTH`, `@repo/contract/password`, set
  as better-auth's `minPasswordLength`); the sign-up and new-password forms state it and check it
  before sending. better-auth's background tasks (the reset email, pruning the rate-limit table,
  revoking the OAuth tokens tied to a session that ends) aren't awaited by the response;
  `startBackground` keeps them alive past it. So a reset request's time doesn't tell whether the
  account exists.

## Web app

```
(marketing)/                 landing, about, contact, privacy, terms
(docs)/docs/[[...slug]]      docs (fumadocs); docs and marketing pages also serve Markdown
(auth)/auth/*                login · register · password reset
(auth)/invite/[id]           accept or decline an invitation
(auth)/oauth/workspace       an MCP client's sign-in: pick the workspace it connects to
(auth)/oauth/consent         …and what it may do (admin permissions unticked)
(auth)/workspaces            the app's entry: opens the workspace used last
(auth)/workspaces/new        make a workspace (for someone in none)
(app)/[workspace]            workspace home: home.main's sections
(app)/[workspace]/objects    opens the first object, or the home page when there is none
(app)/[workspace]/objects/[slug]             records page: the view's type (table, board), views,
                                             filter/sort, inline edit, AI columns, actions
(app)/[workspace]/objects/[slug]/[recordId]  record page: record.aside beside record.tabs
(app)/[workspace]/settings/workspace     General: rename the workspace, delete it (owners);
                                         (/<slug>/settings redirects here: next.config redirects)
(app)/[workspace]/settings/members       members and roles, invitations, leave the workspace
(app)/[workspace]/settings/data-sources[/id]  connect a source, test, import tables
(app)/[workspace]/settings/objects[/slug]     objects + fields editor
(app)/[workspace]/settings/plugins[/pluginId] turn on/off, settings, secrets
(app)/[workspace]/settings/ai            model provider, BYO key, connected apps, API keys, MCP
```

`[workspace]` is the workspace's slug. Its layout gates every page (`requireMember`) and wraps
them in `WorkspaceProvider` (`components/app/workspace-provider.tsx`): the slug, which every link
within the workspace starts with (`useWorkspaceSlug`), and that workspace's own query client,
whose calls name it. It settles one snapshot (`workspace.get`, `objects.list`, the shell layout)
and hydrates the sidebar, the side panel and the workspace name from it, so the server renders
their sections and role-gated controls as the hydrated page does.

The side panel (`ShellAside`, `components/layout/shell-aside.tsx`) shows `shell.aside`'s occupant,
the copilot plugin's dock, behind a Suspense boundary of its own: docked on the right from `md`, a
sheet below, opened from the page header or with ⌘J. The home page settles `workspace.get` and its
layout. The records page renders the view's type in its frame (see [Views](#views)). The record page
is an aside plus tabs, both from core-record's panels: the title card over `record.aside` beside
`record.tabs`, with its layout settled under the URL's slug. The sidebar's workspace menu links to
the person's other workspaces (plain navigation: the URL changes, other tabs keep theirs) and
creates new ones.

### The web app's cache

Pages read through TanStack Query with oRPC's utils (`orpc/client.ts`), and every write is a
mutation of them. What each write does to the cached reads is one table,
`orpc/mutation-effects.ts`, with an entry for every write procedure of the contract: TypeScript
requires one for each procedure not in `READ_PROCEDURES`, and a test holds that list and the
table's keys to the contract's access meta (`kind`). An entry says:

- **what to refresh**: partial-match keys (`orpc.records.get.key()`, or one entity's reads,
  `orpc.dataSources.get.key({ input: { dataSource } })`), refetched where a page shows them or
  only marked stale (a deleted field's record lists: an open grid's list may still filter by it
  until the refetched schema drops it). Record writes refresh the reads that show records and
  the activity feed (`records.activity`, the home page's own read), not the workspace summary;
  deleting an object or a data source refreshes the feed too (their records' events leave it).
  A schema change refreshes the record page's layout (`layouts.get`: its options name fields),
  and turning a plugin on or off refreshes `layouts.get` and `objects.get`.
  An entry reads the write's input: a field renamed (its label or description alone) refreshes
  its object's schema and the related records that carry their fields, not the record lists,
  which a change of its config or visibility refreshes.
- **what it retired**: a deleted entity's reads (an object's record layout among them), and a
  cached "not found" of the slug a create took. Their requests are cancelled; a read no page shows is removed, and one a page still shows
  while it leaves is marked stale without a refetch; the families refreshed with them leave them
  out.
- **cache writes instead of a refetch**: a view's save writes the saved view into the cached
  `objects.get` (the grid saves its view as it is edited), and a layout save writes the layout it
  got back into that target's `layouts.get` and refreshes its history.
- **what to refresh when refused** because what the caller read changed under it (CONFLICT,
  NOT_FOUND, FORBIDDEN, or a field order whose fields changed): a team change re-reads the team
  and the viewer's role, so the page stops offering what they can't do; a layout save re-reads
  that surface's layout and history; a reorder re-reads its list.

The query client's MutationCache (`orpc/query-client.ts`) applies it once for every mutation,
found by the mutation key oRPC sets (`[["records", "update"], { type: "mutation" }]`), after the
mutation's own `onSuccess`/`onError`. Its refetches start then but don't hold the mutation up: it
resolves once the server answered, so a dialog closes at once and the page's reads catch up
behind it. A mutation whose page goes on with what the write changed (a control showing the value
asked for until the page has it, a form compared with what's stored, a list it then picks from)
returns `readsRefreshed(client, keys)` from its own `onSettled`, which joins those refetches and
keeps it pending until they land. Writes of one procedure that overlap refresh
once, after the last settles (a refetch between them would show the older values); a write whose
outcome is unknown (`OUTCOME_UNKNOWN`) refreshes as if it landed. The cache also shows every
failure as a toast unless the mutation shows it itself (`meta: { errorToast: false }`), and a
write's `warning`. A mutation's own options add only what is its own: navigation after a create,
its success toast, an optimistic row; a grid that wrote its answer into its rows (in its own
`onSuccess`, which runs first) lists them in `meta.updated`, which keeps them in place (marked
stale, not refetched) unless a write that overlapped them failed with its outcome unknown or was
refused. A board's move does the same, listing its loaded columns. The copilot applies the same
table when a tool call finishes (`applyAgentCalls`, `orpc/agent-calls.ts`, which
`plugins/copilot/src/copilot-writes.ts` reaches through the host), by the tool's procedure and
its input; without the procedure's answer (the tool's is its presentation), the cache writes fall
back to refreshing: a layout change refreshes `layouts.get`.
The page beside the copilot stays where it is, so a read of what a call deleted that the page
still shows is read again (the record page then says "Not found") rather than kept stale.

A write sent outlives the page that made it: the link sends every call the contract declares
`kind: "write"` with `keepalive` (`orpc/keepalive-writes.ts`), so a reload or a closed tab just
after the request left doesn't take it along. Only a call that says it `diesWithPage` goes without,
as a view's routine saves do (below). The bodies of a page's unfinished keepalive fetches
may total 64 KiB, one counting until its whole answer is in, and past that the browser refuses
with the TypeError of a failed network, which can't be retried: the write may have landed. So the
link keeps the same count, and a call that wouldn't fit goes without `keepalive`: it works, but
leaving the page before its request is done can cost it. That counts for all writes in flight
together: a small one sent beside a large one can be the one that goes without.

`keepalive` only keeps a request that exists, and a view's changes wait: out a quiet period, then
for their turn, one save at a time (`view-draft.ts`). Leaving the view inside the app ends the quiet
period and keeps the turns: nothing cancels a slow save there, so a newer one mustn't pass it. When
the page may be going (`onPageExit`: it is hidden, the last a phone is sure to report, or
`pagehide`, for a browser that unloads it without that), no turn is sure to come: the draft sends
what it holds at once, with `keepalive`, past a save still unanswered, and what was queued stays
back. It listens for as long as it holds anything, past the view's own life. A value still in a
debounce (a filter's typed text, `useDebouncedCallback`) reaches the draft first, on a page exit
only. The saves of the quiet period go without `keepalive` (`diesWithPage`), so that a page's last
save can't be overtaken: the browser cancels a save left on its way, which would otherwise land
after the save sent on leaving and put an older value back. That save names every part the view may
store differently either way, so it stands in for the one cancelled and for a change undone
meanwhile. The browser fails a save it cancels while `pagehide` is still reaching the page's
listeners, so the draft can hear of the exit just after the failure (measured in Chromium: on a
reload, a link or a move to another site, inside `pagehide`'s own task; closing a tab fails nothing).
A failed save stays under way until its task is over, so that exit still sends what it carried.
That is its only further go: past that task it is forgotten, on screen or not, and no exit sends it.
The person was told it failed, and by then the view can store something newer.
A page only hidden cancels nothing: the older save goes on and can be stored or answered last,
which puts its value in the view or in the cached read. So once the two are over the save sent on
leaving goes again, as a routine save, both then ending on the newer value, and saves go one at a
time from there.

What can still be lost:

- A save sent on leaving that doesn't fit the quota goes without `keepalive`, so it can die with the
  page, and with it the save it stood in for. So can any other write over the quota that hasn't
  finished when the page goes.
- A routine save the server already holds can't be cancelled. If it is applied after the save sent
  on leaving and the page is gone, nothing sends that one again: the older value stays, for the
  parts both name.
- A routine save a browser cancels in a task before `pagehide`'s: it is forgotten, as any failed
  save is, before the exit is heard. Chromium doesn't do this; Firefox and Safari aren't measured.
- A newer save, where two drafts overlap. Opening a view again makes a new draft (a view tab, a type
  switch), and nothing orders it after the old one: until the old draft's saves are answered, they
  can land after the new draft's, and a page exit sends the old draft again.
- A value still in a debounce when its input goes inside the app: a filter's typed text, with its
  menu closed or its view left within the 300 ms, doesn't reach the draft. Unmounting doesn't call
  it on: that is also how a row removed or an operator changed goes, and the value would put the
  old row back.
- A write that needs an earlier answer can't leave without it: the values of a paste into rows it
  had to add (the rows' ids), and a view's type switch behind its pending saves (they name the old
  type's options, which the server would apply to the new type).
- A browser that fires neither event (it crashes, the process is killed) takes the draft with it.

A page reloaded under a write can read before it lands, and shows the value it replaced until its
next read. A save sent on leaving loses that race, every time in Chromium: `pagehide` comes with
the next page's answer, so the reload's own request left first.

## Not in v1

Calendar views, dashboards, lists (Attio-style list entries), a record layer that applies to all
objects, slot groups, options versioning, `plugins.query`, sorting by overlay attributes,
third-party plugin install, outbound webhooks, private-network data sources, real-time
collaboration.

Deferred until something shipped uses them: bb's exclusive-slot preference, pre-write hooks,
per-plugin skills.
