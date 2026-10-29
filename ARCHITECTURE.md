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
   key (and no AI Gateway model) → the web-search plugin reports `needs_configuration`.
5. **Workspace = better-auth organization.** Every app table carries `organization_id`, read from
   the verified principal (for someone signed in, the workspace the request names by its slug —
   the page's URL, or the header its calls carry — once they are checked to be a member of it; an
   API key's or an OAuth grant's workspace, or the one the copilot's token names), never from an
   id the client sends. See [Workspaces and members](#workspaces-and-members).

## Packages

```
apps/web/                 Next.js 16 app (cacheComponents) + fumadocs docs + the eve copilot
                          under agent/
packages/contract/        oRPC contract: zod inputs, type-only outputs, CRM value/filter/view schemas
packages/db/              Drizzle schema (auth + app metadata tables) and the app client (every
                          transaction opens arming its idle timeout and keepalives)
packages/service/         implements the contract: routers, auth, data sources, record service,
                          plugin runtime, run engine, AI model factory, API keys, MCP server
packages/plugin-sdk/      plugin authoring types + define helpers (manifest, server and app
                          subpaths), plus shared helpers (model-error, util, testing)
packages/ui/              shadcn base-vega primitives + AI components (message, prompt input, trace,
                          approval card, shimmer text, loading state)
packages/datagrid/        tablecn data-grid + data-table filter/sort menus (vendored, Base UI)
plugins/web-search/       "Find records" from the web (Exa, Parallel, Firecrawl, gateway search)
plugins/ai-enrich/        AI attribute type: prompt → value per record, with evidence
plugins/copilot-instructions/  workspace notes for the built-in copilot and MCP clients
```

Dependency direction: `db → contract`, `plugin-sdk → contract`, `datagrid → contract, ui`,
`plugins/* → plugin-sdk, contract, ui, datagrid`, `service → contract, db, plugin-sdk, plugins/*
(server entries)`, `web → everything`. Plugins never import `@repo/service` or `@repo/db`; they get
capabilities through the `PluginContext` the runtime hands them.

## Data model (our database)

All tables are `pgTable.withRLS`; the app's are keyed by `organization_id → organization.id on
delete cascade`.

| Table                 | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data_source`         | A Postgres the workspace's objects live in. `kind: managed \| postgres`. `name` (unique in the workspace: `name_key`), connection fields + `secret` (AES-256-GCM envelope of the password; never projected to clients), `ssl_mode`, `access_mode: read_only \| read_write`, `schemas[]`, `managed_schema`, status.                                                                                                                                  |
| `object`              | A table exposed as a CRM object (People, Companies, Deals, or anything introspected). `source_schema/source_table`, `primary_key[]` (null ⇒ read-only, no record pages, no overlay), labels (the plural one, its name, unique in the workspace: `name_key`), icon, `label_attribute_id`, `can_insert/update/delete`, `approx_rows`, `origin: managed \| introspected`.                                                                              |
| `attribute`           | A field on an object. `label` (unique in its object: `label_key`), `type` (core type id or `<pluginId>/<type>`), `storage: column \| overlay`, `column_name`/`pg_type`/`is_array` for column storage, flags (`is_nullable`, `is_primary_key`, `is_read_only`, `is_system`, `is_hidden`), `config` jsonb (per-type: select options, currency code, relation target, AI prompt…), `drift`.                                                            |
| `record_value`        | The overlay: `(attribute_id, record_id)` → `value` jsonb + `status` (`idle/queued/running/done/failed`) + `error` + `provenance` (actor, sources, evidence, model). AI and plugin attribute values live here for every source kind.                                                                                                                                                                                                                 |
| `record_event`        | Activity timeline + audit log per record: `created/updated/deleted/enriched/comment`, actor (`user/agent/plugin/api_key/oauth/system`), `changes[]` (a value a later edit replaced first is `superseded`), `announce_at` (plugins still to be told, at least once).                                                                                                                                                                                 |
| `record_write_intent` | The outbox of source writes not booked yet (see Records): `write_id`, its `seq` and `seq_at`, the bookkeeping `plan`, the source transaction's `source_xid` and `source_identity`, `clears`, and the sweep's `next_attempt_at` (lease or backoff), `attempts` and `last_error`. Inserted right before the source COMMIT; booking the write deletes it.                                                                                              |
| `view`                | Saved table view per object: `config` jsonb (`ViewConfig`: columns, filter, sorts, row height).                                                                                                                                                                                                                                                                                                                                                     |
| `plugin_installation` | Per-workspace plugin state: `enabled`, `settings` jsonb (non-secret), `secrets` (GCM envelope of a JSON map, write-only over the API). No row: the manifest's defaults (`defaultEnabled`), until a change stores one.                                                                                                                                                                                                                               |
| `plugin_kv`           | Small per-workspace plugin storage `(organization_id, plugin_id, key) → jsonb`.                                                                                                                                                                                                                                                                                                                                                                     |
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

Values are normalized by the adapter: numbers → `number` (or their text when a number would lose
precision: an integer past the safe range, a decimal of over 15 significant digits), `date` →
`YYYY-MM-DD`, `timestamp/timestamptz` → ISO string, arrays → arrays, json → `JsonValue`.

A write's bookkeeping (its overlay values and the activity event) lands in our database, the
change in the source, never in one transaction (`crm/bookkeeping.ts`). Every write is ordered by
one `seq` (`record_write_seq`, CACHE 1, so it rises in real time across sessions), taken where the
write proved its records; its source write commits in the source's own transaction; then its
bookkeeping is booked in ours.

- **Where the `seq` is taken.** A write with a source part (create, update, delete) takes it in
  its source transaction, once its rows are written and deferred constraints checked (a deferred
  key makes an INSERT wait for a DELETE of its key there), right before COMMIT: its
  `beforeCommit` records the write's **intent** (`record_write_intent`: the plan, the source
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
- **One advisory key per object orders what row locks can't** (`datasource/postgres/adapter.ts`).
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
  rows apply in `seq` order, whether or not the source enforces the key as unique. Only
  `read_write` sources take it (on a `read_only` one the CRM can't delete). A create whose values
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
  `txid_status(bigint)` (granted to PUBLIC by default). A source that refuses one fails every
  write before any work (FORBIDDEN, naming it and the grant), and its connection test lists it;
  reads, and overlay values on `read_only` sources, need none of them. Telling a failover apart
  reads `pg_control_system()`, `pg_walfile_name(pg_lsn)` and `pg_current_wal_insert_lsn()`
  (PUBLIC on PostgreSQL 12–17). PostgreSQL checks EXECUTE before a statement runs, whatever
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

Core types (registered through the same registry plugins use, `packages/service/src/crm/field-types.ts`):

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

Plugin types are namespaced: `ai-enrich/ai` is an overlay attribute whose `config.plugin` carries
the prompt, output type and grounding.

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
at 5,000 keys). Overlay attributes are not sortable in v1. Paging is keyset (`(sort cols…, pk)`,
opaque base64url cursor; an offset for objects without a key), limit ≤ 200; counts are
`reltuples` estimates without a filter and capped (`10,000+`) with one.

## Data sources

```
packages/service/src/crypto/
  secret-box.ts            AES-256-GCM envelopes under one key: DATA_ENCRYPTION_KEY when set,
                           else HKDF(BETTER_AUTH_SECRET)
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
  postgres/compile*.ts, cursor.ts  filters, sorts, search, keyset cursors → parameterized SQL
  postgres/normalize.ts    text ↔ JSON values per column kind
  postgres/transaction.ts  one transaction per operation: a parameterless first statement setting
                           its timeouts (READ ONLY for read_only sources and proves), taking the
                           object's advisory key and, for a write, its transaction id; a
                           client-side deadline; one abandoned or cut off is ended on the server
  postgres/outcome.ts      a lost COMMIT's outcome: the session ended, then txid_status polled
                           on a dedicated connection (`resolveCommit`)
  postgres/adapter.ts      test, introspect, list, count, checkKey, getMany, matchIds,
                           proveRecords, insert, updateMany, delete, checkCommits: updates and
                           deletes lock their rows in key order first (so they never deadlock on
                           them), writes check deferred constraints before COMMIT, and one the
                           server ends to break a deadlock runs once more
  managed/schema-manager.ts  DDL for managed sources: CREATE SCHEMA ws_<…>, CREATE TABLE per
                           object, ALTER TABLE ADD/DROP COLUMN per attribute, advisory-locked
```

- **Managed** (`kind: managed`): every workspace gets one as it is made (`crm/bootstrap.ts`, in
  the transaction that creates the workspace) — a schema `ws_<…>` (named from the workspace id)
  in our own Postgres, with People, Companies and Deals created as real tables. Creating objects
  and attributes runs DDL. It uses the same Postgres adapter as a connected database
  (`datasource/postgres/adapter.ts`), on our own database, so the code path is the same; its
  tables are plain Postgres tables (`pg_dump -n ws_<…>` copies them). Every
  workspace's managed source shares one pool of 4 connections, of which one workspace holds at
  most 2 at once, handed out round-robin (`crm/adapters.ts`): one workspace's bulk writes queue
  on its own share instead of holding up everyone's records. A transaction that waits more than
  10 s for its share fails as a timeout before it writes anything.
- **Postgres** (`kind: postgres`): the user's database. Connect → test → introspect → pick tables
  → objects + attributes are created from the snapshot. Read-only by default. New attributes on
  these objects are overlay-only; DDL never runs against a customer database. A new endpoint
  (host, port, database, user, SSL mode) goes through `dataSources.updateConnection` with its
  password, tested before it is saved, so a stored password never reaches a host it wasn't
  entered for; `dataSources.update` changes only the name, schemas and access mode.
- **Encryption key.** Passwords, plugin secrets and BYO model keys are AES-256-GCM envelopes with
  the row identity as additional data, under one key: `DATA_ENCRYPTION_KEY` when set, else one
  derived from `BETTER_AUTH_SECRET`. Set `DATA_ENCRYPTION_KEY` in production, from the start:
  envelopes sealed with any other key (the derived one, before it was set; an older one) don't
  open, and their secrets have to be entered again (a data source asks for its password).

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

Registries: `packages/service/src/plugins/registry.ts` (server entries, static imports) and
`apps/web/src/plugins/registry.ts` (app entries). Collisions (action ids, field types) fail
`registry.test.ts`.

## Agents

**Agent tools** — generated from the contract, one per procedure agents may call
(`@repo/contract/agent-catalog`): `records.updateMany` is the tool `records_update_many`, titled by
its OpenAPI summary and described by its OpenAPI description (the agent description, required),
with MCP annotations from its access hints. `packages/service/src/agent-tools/registry.ts` builds
them once (input schema, JSON Schema, annotations) and filters them per caller: the acted-for
person's role now and the scopes the caller holds. A call (`agent-tools/call.ts`) validates the
input, calls the procedure through the app router as the caller (so auth, scopes, roles,
validation and DTO projections are the router's own), and presents the result for a model
(`agent-tools/presenters.ts`): record values by slug, absolute links, runs with their log tail,
invitations with their link, agent page sizes (`records_list` at most 50). Lists, activity and
write results cut long values and name each one cut with its full length (`truncated`), so a
model never writes a cut value back; `records_get` reads a record whole (with `attributeIds` for
a wide one). Everything else passes through whole. A read over 60,000 characters is a tool
error naming the inputs that ask for less, never cut JSON; a data source with too many tables to
list is listed by name. The procedures only people may call (the copilot's threads, a
person's other workspaces and invitations, the copilot's stream token, the workspace an OAuth
sign-in connects to) are no tool, each with the `reason` agents are told.

**Built-in copilot** — the eve agent in `apps/web/agent`, a chat over the workspace:

- Its tools are the same agent tools (`tools/crm.ts`, an eve dynamic resolver run at the start of
  every turn, so a promotion or demotion reaches an open thread): every tool the person's role
  allows now, with every scope. Each call goes through the router as the `copilot` principal,
  which re-reads the person's standing and role on every call and records the change as the
  Copilot's. The person approves every write and every open-world call (any plugin action, a
  connection or model test, an invitation email) before it runs; the approval card is built from
  the catalog (summary and the call's subject, destructive tools in red, `writeOnly` fields
  masked). The page beside the chat applies each finished write's effects from the same table
  the app's own mutations use (`orpc/mutation-effects.ts`, see [The web app's
  cache](#the-web-apps-cache); `components/copilot/copilot-writes.ts`), and opens the app's
  entry (`/workspaces`) after the copilot leaves or deletes the workspace. eve's default harness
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
  before every model step and tool call. A follow-up message marks the thread active.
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
them, and its endpoints are disabled (404). Roles are `owner`, `admin` and `member`: owners and
admins manage data sources, plugins, AI settings, API keys and the team; only owners delete the
workspace; everyone works with records, views and the copilot.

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
  owner and sets up its managed source with People, Companies and Deals and their views
  (`bootstrapWorkspace`) in one transaction, then adds the sample records; if any of it fails,
  nothing is left (the managed schema, made on its own connection, is dropped again). Sign-up
  makes the person's first workspace in its hook; if that fails they are still signed in, and
  land on `/workspaces/new`. A workspace's pages never wait for a first visit to set it up.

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
(app)/[workspace]            workspace home: objects, recent activity, onboarding
(app)/[workspace]/objects/[slug]             records grid (views, filter/sort, inline edit, AI
                                             columns, actions)
(app)/[workspace]/objects/[slug]/[recordId]  record page: fields, related records, activity
(app)/[workspace]/settings/workspace     General: rename the workspace, delete it (owners);
                                         (/<slug>/settings redirects here: next.config redirects)
(app)/[workspace]/settings/members       members and roles, invitations, leave the workspace
(app)/[workspace]/settings/data-sources  connect Postgres, test, import tables
(app)/[workspace]/settings/objects       objects + fields editor
(app)/[workspace]/settings/plugins       enable/disable, settings, secrets
(app)/[workspace]/settings/ai            model provider, BYO key, connected apps, API keys, MCP
```

`[workspace]` is the workspace's slug. Its layout gates every page (`requireMember`) and wraps
them in `WorkspaceProvider` (`components/app/workspace-provider.tsx`): the slug, which every link
within the workspace starts with (`useWorkspaceSlug`), and that workspace's own query client,
whose calls name it. The copilot panel docks on the right of every page of it and receives the
current object, view and selection as client context. The sidebar's workspace menu links to the
person's other workspaces (plain navigation: the URL changes, other tabs keep theirs) and creates
new ones.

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
  An entry reads the write's input: a field renamed (its label or description alone) refreshes
  its object's schema and the related records that carry their fields, not the record lists,
  which a change of its config or visibility refreshes.
- **what it retired**: a deleted entity's reads, and a cached "not found" of the slug a create
  took. Their requests are cancelled; a read no page shows is removed, and one a page still shows
  while it leaves is marked stale without a refetch; the families refreshed with them leave them
  out.
- **cache writes instead of a refetch**: a view's save writes the saved view into the cached
  `objects.get` (the grid saves its view as it is edited).
- **what to refresh when refused** because what the caller read changed under it (CONFLICT,
  NOT_FOUND, FORBIDDEN, or a field order whose fields changed): a team change re-reads the team
  and the viewer's role, so the page stops offering what they can't do.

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
refused. The copilot applies the same table when a tool call finishes
(`components/copilot/copilot-writes.ts`), by the tool's procedure and its input; without the
procedure's answer (the tool's is its presentation), the cache writes fall back to refreshing.
The page beside the copilot stays where it is, so a read of what a call deleted that the page
still shows is read again (the record page then says "Not found") rather than kept stale.

## Not in v1

Kanban/calendar views, lists (Attio-style list entries), sorting by overlay attributes,
third-party plugin install, outbound webhooks, private-network data sources,
real-time collaboration.
