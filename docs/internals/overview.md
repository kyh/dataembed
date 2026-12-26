# Architecture

The map of what exists and the constraints that span it. [README.md](../../README.md) says what
we're building, [AGENTS.md](../../AGENTS.md) how to work here, [decisions.md](./decisions.md) the
choices a change could quietly undo; module headers hold the detail. A bare path is in
`packages/service/src` unless its section names another root; `@repo/contract/…` is
`packages/contract/src/…`.

## Three layers

1. **A database client.** A workspace connects Postgres databases (or builds a demo). Every
   table is an object, every column a field, every row a record, read and written live. Our
   database holds config, credentials, the activity log and agent bookkeeping, never a copy of a
   row.
2. **An AI built in.** One agent on eve does every AI job, on any model the Vercel AI Gateway
   serves. It reaches dataembed only through the tools external agents get over `/mcp`, built
   from the contract and called in process. An editor's one-shot assist (SQL completion, edit and
   fix, Ask AI filter) is one model call through the gateway, with no agent and no tools.
3. **A view layer people shape.** Views, page layouts and workspace plugins resolve as defaults,
   then an Everyone layer, then the viewer's Just-me layer. The core UI ships as plugins.

## Packages

```
apps/web/                  Next.js 16 (cacheComponents): the app, docs, marketing, and route
                           handlers for oRPC, OpenAPI, MCP and crons; `agent/` is the eve
                           agent, served at `/eve/v1`
apps/desktop/              the Mac app: an Electron shell around the deployed web app
packages/contract/         the oRPC contract: zod inputs and outputs, access meta, the agent
                           catalog, object and record schemas, layers, layouts, places, UI specs
packages/service/          implements it, one folder per contract domain with its router beside
                           its service code; postgres/ the source-database layer, agent/,
                           agent-tools/, mcp/, auth/
packages/db/               Drizzle schema (ours and better-auth's) and the client
packages/plugin-sdk/       the plugin API: manifest, server, app, contributions, read-state, testing
packages/bundled-plugins/  the composition root: every first-party plugin's entries
packages/ui/               shadcn base-vega primitives and chat parts, AI components, the TanStack
                           form kit
packages/datagrid/         the vendored tablecn data grid
packages/lint/             the repo's own oxlint rules, loaded by `oxlint.config.ts`
packages/field-types/      core's field types: a library the host reads, not a plugin
plugins/*                  the first-party plugins, one package each
```

Dependencies run one way: `contract`, then `db`, `ui`, `datagrid`, `plugin-sdk`, `field-types`,
`plugins/*`, `bundled-plugins`, `service`, and `web` on top. Plugins import only `plugin-sdk`,
`contract`, `ui` and `datagrid` of ours (`oxlint.config.ts` enforces it); they reach the app through
`PluginContext` on the server and `useHost()` in the browser.

## Our database

`packages/db/src/drizzle-schema.ts`, every table `snakeCase.table.withRLS`: a column's name is its
key in snake_case, never written by hand. An entity row spreads `baseColumns`: a uuid `id` that
Postgres mints, and timestamptz `created_at` and `updated_at`. Append-only `activity`,
`thread_events`, `bridge_frames` and `ai_spend` have no `updated_at`; composite-key and 1:1
extension tables no `id`. better-auth's tables have the same ids (`generateId: "uuid"`), and it
sends none, so each needs the column's default. Ours, but `waitlist`, are keyed by `workspace_id`,
and reference each other by composite `(workspace_id, id)` keys, so a row never points into another
workspace. The `on delete set null` links between workspace tables are single-column
(`objects.label_field_id`, `agent_sessions.object_id`, `agent_sessions.automation_id`,
`api_key_issuances.issued_by_connected_app_id`, `agent_session_id` on `approvals` and `activity`,
and `approvals`' `api_key_id` and `connected_app_id`): their ids come from rows already resolved in
the workspace, never from input. A column naming a row by its role says the table it points at
(`created_by_user_id`, `reverts_activity_id`). PostgreSQL 15+ (`layers`' key is
`NULLS NOT DISTINCT`). No migrations: `drizzle-kit push` brings a database to the schema, and
`pnpm -F db push:check` fails when a second push would change anything.

- `data_sources`: `connection` (never a secret), sealed `secrets`, `connection_version`,
  `access_mode` (`read_only`, `read_write`; neither reaches the schema), `schemas[]`, health evidence (the
  last check, sync, claim and failure, written only by `data-source/source-health.ts`), and
  `demo_built_at`, set only on a demo.
- `objects`, `fields`: a table and its columns, with the key (`key_columns`), the writes the
  database grants (`insert_granted`…), `missing`, `hidden`, a field `type` and `config`.
- `views` (a name and a place) and `layers` (everything layered); `view_links`, a view published
  at `/share/<token>`: its options and a password's hash, never a row (the page reads the source on
  every visit, as its publisher with the read scope) or the token (an HMAC of its id under a key
  derived from the auth secret, so rotating that secret closes every link).
- `automations` (a trigger, a prompt, the person and scope it runs as, its queue, the MCP servers
  it may use), `mcp_servers` (a workspace's MCP server, its headers sealed) and `ai_spend` (by
  feature, each increase of an agent session's model spend as it is recorded, and each one-shot
  call's cost with no session, in fractions of a cent; kept after its session is purged: what
  `ai.usage` and billing count).
- `bridges` (a computer that serves local sources, as many as it reaches: the hash of its pairing
  code or of the secret its `pnpm bridge` keeps, or of its credential, one state at a time, its
  last poll, and whether that poll spoke an older protocol) and `bridge_frames` (messages in
  transit, deleted as read; not UNLOGGED, which drizzle-kit can't declare);
  `data_sources.bridge_id` names a local source's computer, its `connection` the host, port,
  database and user there, and such a source's `secrets` stay null: its password is kept on that
  computer.
- `activity`; `agent_sessions`, `thread_events` (a thread's history), `approvals` and
  `allowances`; `plugin_installations` (on or off, and settings); `api_key_issuances` (a key's
  scope, creator and issuer); `waitlist`.
- better-auth's (`packages/db/src/drizzle-schema-auth.ts`): `users`, `sessions`, `workspaces`
  (its organizations, with `ai_model`: the agents' model, null for the deployment's default),
  `members` (`role` checked against `MEMBER_ROLES`), `invitations` (`status` in our words:
  every organization endpoint is disabled, so no better-auth path reads it), `rate_limits`,
  `api_keys` (the api-key plugin's, sha256 only),
  `connected_apps` (the OAuth provider's consents) and the other `oauth_*` tables.
  `auth/auth-schema.ts` maps its models and fields onto these names for both instances.

Credentials we must read back, and an approval's input, affected records and answer, are sealed with
better-auth's `symmetricEncrypt` (`crypto/secret-box.ts`), typed `Sealed` so plaintext in a sealed
column fails to compile: XChaCha20-Poly1305 in its versioned `$ba$<version>$` envelope. The sealed
payload names its row, and opening refuses any other. The key is `DATA_ENCRYPTION_KEY`, else derived
from the auth secret; listing versions (`2:<new>,1:<old>`) rotates it, the first sealing and every
one opening. A secret under a version no longer listed, or in any other format, is refused: a
source's password is entered again, and a pending approval can't run.

## The contract

`@repo/contract` is the API's single source of truth. `@repo/service` implements it
(`os = implement(contract)` in `orpc.ts`), and `os.router` (`root-router.ts`) fails to compile if a
procedure is missing or mistyped. Each feature is a `<feature>-schema.ts` and a
`<feature>-contract.ts`, registered in `@repo/contract/index.ts`.

- **Bases** (`@repo/contract/base.ts`). `workspaceProcedure` puts the workspace's slug in the input
  (`workspace`); a procedure adds its own slug-free input and oRPC merges them. `sessionBase` is
  for a signed-in person outside any workspace, `publicBase` for anyone.
- **Access meta** (`@repo/contract/access.ts`), on every procedure. `callers` is `agents` (with a
  `scope`, read < write < admin, and optional `ownerOnly`), `people` (with the `reason` agents are
  told) or `anyone`. `kind` is `read` or `write`; a write names what it `invalidates` (a namespace
  or a read procedure) and may be `irreversible` or `leavesWorkspace`. Hints (`destructive`,
  `idempotent`, `openWorld`) become MCP annotations.
- **Outputs are zod**: oRPC validates what a handler returns and strips undeclared keys, a
  runtime allow-list. Handlers still return explicit projections (`*-dto.ts`).
- **Everything reads the meta.** The middleware enforces it; `@repo/contract/agent-catalog.ts`
  makes every `agents` procedure a tool and every `people` one an excluded operation;
  `@repo/contract/procedure-access.ts` (`mayCall`) decides what a page offers; OpenAPI carries it
  as `x-dataembed-access`; the web cache reads `invalidates`.

## Requests and principals

| Route                                   | Speaks                    | Credential                          |
| --------------------------------------- | ------------------------- | ----------------------------------- |
| `/api/orpc`                             | oRPC, for the web app     | the session cookie; a bearer is 401 |
| `/api/v1`                               | OpenAPI (`/openapi.json`) | API key `de_…`, or the cookie       |
| `/mcp`                                  | MCP, stateless            | API key, OAuth `deo_…`              |
| `/eve/v1`                               | eve, for the app alone    | a token minted per call             |
| `/api/cron/*`                           | Vercel Cron               | the `CRON_SECRET` bearer            |
| `/api/hooks/automations/<automationId>` | an automation's webhook   | its secret, bearer or `?secret=`    |
| `/api/bridge/*`                         | a bridge's poll and posts | a bridge credential `deb_…`         |

Those a browser can call refuse another origin (`apps/web/src/orpc/http.ts`). `createORPCContext`
(`orpc-context.ts`) resolves the credential once into a `RequestPrincipal`: anonymous, session,
API key, connected app, agent session, a demo visitor's copilot, or rejected; a bearer never falls
back to the cookie.

Routers apply `requireWorkspace`, `requireSession`, `allowVisitors` or `allowAnyone` on the implementer, so they run
before input validation. `requireWorkspace` refuses a `people` procedure to any credential, then
resolves the slug into a `WorkspaceContext` (`workspace/resolve-workspace.ts`, once per request): a
person must be a member; a key, app or agent session acts only in its own workspace. The context
holds the actor, the acted-for person, their role now, and a scope: the credential's, capped by the
role's ceiling (viewers read, members write, owners and admins admin). A `forOneself` procedure (a
person's own layer, saved queries, apps and seat) passes a person's own session whatever the role,
so a viewer keeps their Just-me tweaks while no read credential writes.
`workspace/procedure-access.ts` checks callers, role, then scope, each refusal saying what fixes
it. Last, `holdForApproval` holds an irreversible call by anything but a session, unless an
allowance lets it run (see Approvals). A credential acts only while its person stands
(`workspace/standing.ts`): leaving ends it. A key is better-auth's api-key plugin's, on an
instance never mounted (`auth/api-key-plugin.ts`), so only `apiKeys.*` makes, lists and revokes
one; `api_key_issuances` holds what the plugin can't: its scope, the membership it was made with
and who issued it. Its status is derived on every read (`api-key/key-state.ts`), through that
membership, so it stays dead after a rejoin. Who may change whose role, remove whom and leave is
`member/member-rules.ts`, which the members read and the writes share.

Auth is better-auth (`auth/auth.ts`); a workspace is one of its organizations. Sign-up passes
`auth/sign-up-gate.ts`: operators (`OPERATOR_EMAILS`), approved waitlist addresses and pending
invitations get in; it is open while no operator is set, except on Vercel. MCP clients sign in
through its OAuth provider (`auth/oauth-provider-plugin.ts`): one workspace per grant (`pickOf` in
`connected-app/workspace-pick.ts`), scopes up to the person's role. `rate-limit.ts` counts in
Postgres, each limit per the subject its `per` names: a person, a credential, an agent session, an
address, a bridge or an automation.

## Data sources

Postgres only. In `packages/service/src/postgres`, an opened source (`handle.ts`) is a `reader`,
a `writer`, `sql` and `applySchema`:

- **Connecting.** `connect.ts` resolves the host once, checks it against the SSRF blocklist
  (`ip-address.ts`) and pins it, TLS verifying the name; `pool-cache.ts` keys pools by
  `<id>:<connection_version>`; `open.ts` opens a stored source or tests unsaved details.
- **Running.** Each operation is one `READ COMMITTED` transaction that first pins its timeouts
  (`limits.ts`) and formatting (`transaction.ts`, `operation.ts`); a `read_only` source's writes
  are refused up front (`assertCan`, `object/capabilities.ts`) and its transactions run `READ ONLY`.
  `reader.ts` and `writer.ts` run them; writes lock rows in key order, then batch a statement per
  run of rows writing the same columns, in the order given, all or none.
- **Compiling.** `compile.ts`, `compile-filter.ts` and `compile-aggregate.ts` take identifiers only
  from the object's binding (`binding.ts`), a related field's from its object's (an `EXISTS` on
  that table, in the same source), and values only as text parameters (`sql.ts`);
  `normalize.ts` and `type-map.ts` convert at the boundary. A record id is the key's canonical
  text (`record-id.ts`); lists page by keyset (`cursor.ts`).
- **The rest.** `sql-console.ts` is the console: one statement `READ ONLY`, always rolled back
  (the source's role is the real limit), or a script all or nothing, as batches of the bridge
  protocol's statements on a `ConsoleTransaction`: a side connection of ours (`side-console.ts`,
  which alone stops a read at its character budget) or a bridge's computer, refusing any command
  Postgres reports past rows before the commit; `introspect.ts` reads the
  catalogs; `errors.ts` and `driver-error.ts` keep every message safe. The driver is postgres.js
  as patched in `patches/postgres@3.4.9.patch` (`driver-patch.test.ts` holds each fix).

**Bridges** (`packages/service/src/bridge`) serve local sources, databases only one computer
reaches, at any URL it reaches. A source's handle (`bridged-source.ts`, a `SourceHandle` of
`kind: "bridged"`) has no pool and no password: `runTransaction` runs on
`bridged-transaction.ts`'s driver, which opens a tunnel (`bridge-session.ts`) and sends the
transaction's `begin` (the source's host, port, database and user) and its first batch in one
post, each batch the statements asked in one tick; `bridgedConsole` hands the console the same
tunnel. A database that asks for a password the computer lacks closes the tunnel
`NEEDS_SECRETS`, and one that refuses the password kept there closes it `AUTH`: either is a
`needs_password` connection error refused as `needs-password` with the source's id
(`close-error.ts` reads every close code); `dataSources.setPassword` (and a password typed in the connect form) sends one to
that bridge in a `password` message, which it keeps. Messages are `@repo/contract/bridge/bridge-protocol.ts`, carried in `bridge_frames` rows
(with NOTIFY), taken as they're notified (`relay-listener.ts`, LISTEN on the direct URL, since a
transaction pooler can't hold one). The bridge's computer streams its frames from
`/api/bridge/poll`, posts answers to `/api/bridge/frames` and a copy's reports to
`/api/bridge/copy` (`bridge-endpoints.ts`), one sequence per tunnel and direction
(`bridge-frames.ts`). A call without today's protocol header is a 426, and marks the bridge
`outdated`. A tunnel refuses at once while `bridge-status.ts` doesn't read the bridge as online, as
a precondition (`bridge-offline`), in the sentence "<source> is on <computer>, which is offline".
Its clients are `apps/bridge` (`pnpm bridge`, its executor `sessions.ts` on postgres.js) and the
Mac app, which runs the same relay in a utility process (`apps/desktop/src/relay`).

`data-source/data-sources.ts` connects (test, seal the credentials, sync) and changes a connection,
access mode included, only through the irreversible `dataSources.updateConnection`.
`data-source/table-sync.ts` makes every table of the source's schemas an object and each column a
field (keys, enum and `CHECK … IN` options, single-column foreign keys as references), records a key
a keyless table gained (`designateKey`, `object/object-key.ts`: never changing one), and flags a
vanished one `missing`, never deleting it; an admin deletes a field only once its column is gone.
The record service opens sources with `openSource` (`data-source/source-handle.ts`);
`data-source/drift.ts` refuses a table or column already known missing before any statement. A sync
runs after the response (`syncSoon`) for a source listed over five minutes stale, or after a call
that found a table or column changed (`resyncAfterRefusal`, at `requireWorkspace`). Its claim on
`sync_claimed_at` is taken before that answer and is its version: `objects.list` says `syncing`
while one is live, and a sync commits its tables only while no sync claimed after it has
(`syncUnderClaim`). Hiding an object only declutters the sidebar, home and command menu.

## The record service

`record/` is the one path to records for routers, plugins and agents, and a pure view. It resolves
field ids to columns (`bindingOf`, `object/metadata.ts`), validates values by field type
(`object/capabilities.ts` says what each allows, and an object's `writeAccess`), runs one source
transaction and reads the result back. After commit it logs activity, best effort (`logActivity` in
`activity/activity-log.ts`: an entry may be missing, never a change) and returns the entries' ids as
`activityIds`. A list's total is exact, an estimate or at least its count (`RecordTotal`), shown
only through `countLabel` (`@repo/contract/record/record-schema`).

Beside it: `record/record-import.ts` (`records.import`: at most 500 rows, all or none, with a dry
run; a matched row is skipped, updated or failed), `record/record-aggregate.ts`
(`records.aggregate`: grouped count, sum, avg, min, max in one read-only statement), `sql/sql.ts`
(`sql.query` and `sql.explain`, read scope, `READ ONLY`), and `workspace/describe.ts` (`workspaces.describe`,
where an agent starts). Nothing here changes a data source's schema.

`records.list` and `records.aggregate` resolve the same selection. An explicit filter replaces
the saved filter. A plugin can pass `dateRange` to restrict the days without changing the
original join. Table, Documents, Calendar and Kanban use the SDK’s `recordListOptions` and pending edits.
Kanban owns cross-column moves and rollback. App bindings use the SDK’s `ViewRecords` for the table's paging and pending edits,
and `RecordLink` to open a row where the source has a key. Calendar uses the same time zone for
the month restriction in Postgres and day placement in the browser.

## Activity and undo

An entry is a kind and its payload (`@repo/contract/activity/activity-schema.ts`): record
created, updated, deleted, `note_added`; `layer_updated`; view created, updated, deleted;
`records_imported`; `plugin_deleted`; `field_updated`, `object_updated`
(each setting that changed, before and after, `layer/config-changes.ts`); `order_updated` (one
reorder of an object's fields or views or the workspace's objects, as moves, `reorder.ts`). Config writes log in
their own transaction, record writes after commit. A Just-me change is shown only to its person.
Admin settings (a plugin's enablement and settings, a data source's name and schemas) and an
object's key aren't logged.

In `activity/activity.ts`, `verdictOf` alone gives an entry its undo state, for the list and the
undo alike: `undoable`, `undone` (by whom) or `refused` (with a code). `activity.undo` writes an
entry's `before` back, guarded by its `after`: a record value changed since is a CONFLICT; a config
change puts back only what still holds its `after`, a CONFLICT when nothing does
(`layer/config-changes.ts`, `undoLayerChange`). It covers record updates (an import's too), layer
changes (a workspace plugin's while it isn't deleted), field and object settings, a reorder (all
its moves or none), and a view's update or delete. Creates, deletes of records and plugins, SQL runs and notes are final. Each
entry is undone once (`reverts_activity_id`, unique). People undo their own record, field and object
changes and their reorders of fields and objects, owners and admins any shared one. Pages offer it with `useUndo()`'s toast
(`apps/web/src/components/activity/use-undo.ts`). A daily cron
(`apps/web/src/app/api/cron/activity-prune/route.ts`) clears values after 90 days.

## Layers

A layer (`@repo/contract/layer`) is a sparse map of entries, path to value, for one target: a view,
the shell, home, an object's record page or a workspace plugin. `user_id` null is Everyone, a
member's id their Just-me layer. Resolving (defaults, Everyone, Just-me) is pure code the server,
browser and agents share (`@repo/contract/layer/layers.ts`). Writes lock the rows they change and
merge per path (`layer/layers.ts`): no revisions, no compare-and-set; the last write to a path wins,
and each answers what it changed, for undo.

- **Views.** The `views` row is a name and a place; type, columns, filter, sorts, row height and
  per-type options are paths (`@repo/contract/view/view-layer.ts`), sanitized against the object's
  fields on every read and write (`view/views.ts`). A condition on a reference's `related` field
  names a field of another object, so it is kept while the reference stands and the record
  service checks the rest: a target table or field gone refuses the view's reads.
  `views.update` changes Just-me; create, rename, reorder, delete and `views.saveForEveryone` are
  admin.
- **Layouts.** Surfaces `shell`, `home`, `record`; a closed place catalog
  (`@repo/contract/plugin/places.ts`); plugins declare the panels. `resolveLayout`
  (`@repo/contract/layout`) places them, then applies both layers. `layouts.update` applies ops
  (hide, show, move, configure, reset) to Just-me; `layouts.saveForEveryone` is admin.
- **Themes.** Data a workspace plugin contributes. A theme
  (`@repo/contract/theme`) is only the look: colors per mode, fonts from a closed catalog, radius,
  the spacing unit and the UI text size, each over the base tokens in `@repo/ui/globals.css`. Every
  value parses to a closed type before `themeStyleOf` writes it into a stylesheet, so a theme can't
  inject CSS. The shell layout's `theme` path picks one (`resolveTheme`); with none picked, the
  app wears `BASE_THEME`, which lives in code. There is one frame: the rail and sidebar.
- **In the app** a click saves to Just-me, best effort; a chip
  (`apps/web/src/components/layout/just-me-chip.tsx`) marks where the viewer differs from
  everyone, with Reset and Save for everyone.

## Plugins

**Bundled.** A trusted plugin lives in `plugins/<id>` as `@repo/plugin-<id>`. Export
`./manifest` and either or both of `./app` and `./server` from its package. Run
`pnpm plugins:sync`, then `pnpm install`. Commit the generated imports, package dependencies and
lockfile with the plugin. The sync command reads package metadata. It keeps browser and server
entry points separate. The boundary tests catch stale imports. The product tests pin the shipped
IDs and display order, so review those expectations when adding a new first-party feature.

Table, Chart and Documents use the same view SDK as Calendar. Table supplies the layout and
controls. `RecordGrid` binds the editable grid to the current view, including writes, menus,
selection and Undo. `Original` renders the registered table when another view needs a fallback.
`ViewRecords` supplies paged reads and `AggregateChart` renders aggregates. The closed set of field
types lives in `packages/field-types` and the host reads its bindings directly.

- `manifest.ts`, client-safe data: id, tier (`core` always on, `default` on until an admin turns
  it off), settings, `requiresAi`, and `contributes`: view types, panels, data source types,
  demos.
- `server.ts` (`definePluginServer`): data typed against the manifest: a binding for each
  declared demo (a missing or extra one doesn't compile), and actions keyed by id.
  One rule, `actionOfferProblem` (`@repo/contract/action/action-offer`), says where an action
  is offered and runs. The host fixes the workspace and checks
  procedure access before calling `ctx.records.list`, `.get` or `.aggregate` with validated inputs.
  The context also provides plugin settings and `ctx.agent.startJob`.
- `app.tsx` (`definePluginApp`): a binding for every UI contribution. Connect offers the
  enabled connection forms. Existing connections and pasted desktop URLs always use the
  PostgreSQL binding because that is the only stored connection format.

The runtime is `packages/service/src/plugin`: `registry.ts` validates them once, `plugins.ts` lists,
configures and runs them, each call with its own context. In the browser,
`apps/web/src/plugin-host/registry.ts` indexes the bindings, `ContributionBoundary` contains a
crash, and `useHost()` gives plugin UI the oRPC utils, host components, navigation and the slug.

**Workspace plugins** (`@repo/contract/plugin/workspace-plugin-schema.ts`) are built by an agent
over MCP. One is a manifest stored as a `plugin` layer, so it is written, logged and undone as any
layer: `plugins.create` and `plugins.update` write the author's Just-me version, `plugins.reset`
drops it, `plugins.saveForEveryone` and `plugins.delete` are admin. It has no server code: each
panel, in an additive place, and each page (`/<ws>/pages/<plugin>/<page>`, its declared params
read from the query string) is a spec or a frame. A spec link may name a page the plugin lacks
(`build`): clicking it asks the copilot to build it, so a plugin grows where people click. The runtime's `workspace-plugins.ts` checks a
manifest when written and again before everyone gets it; agents read the catalog with
`plugins.manifestSchema`. Every workspace plugin is the workspace's own: none ships built in, and
a copy is a plain export and install, with no link back to the original.

- **Spec** (`@repo/contract/plugin/ui-spec.ts`, drawn by `apps/web/src/plugin-host/ui-spec`): a tree
  of nodes from a closed catalog, drawn with the app's components. No code: named bindings read
  procedures and buttons call them, through the viewer's client (`procedureUtilsAt`), only those a
  frame may call. A node this build can't draw is salvaged in place. A node joins it with its example (`UI_SPEC_EXAMPLES`, keyed by node
  type so a missing one doesn't compile): agents get every example with `plugins.manifestSchema`,
  and Settings → Plugins → Components draws each live, the same spec agents start from.
- **Frame** (`@repo/contract/plugin/frame-bridge.ts`, `apps/web/src/plugin-host/frame`): author HTML
  in an iframe sandboxed to `allow-scripts` (an opaque origin: no cookies, no storage) under a CSP
  that refuses fetches, reaching the app only through a `MessagePort` its document makes and posts
  to the page before any author code runs. The host takes only each window's first connect, and only
  with the nonce it wrote into that mount's srcdoc: a later connect comes from a page the frame
  navigated to, and a window needn't start with the srcdoc (Safari restores a page a frame navigated
  to into a new iframe on Back). React moving the iframe reloads the srcdoc in a new window, which
  connects anew. Hiding the page (a Suspense fallback, Next's Activity) only stops the host
  answering: calls wait, toasts are dropped. The host runs a call, as the viewer, only when the
  panel declared it and `frameCallAllowed` admits it: a reversible agent tool needing at most write
  that stays in the workspace and changes no plugin. Writes run only while the viewer uses the
  panel, a destructive one after a confirm; navigation waits for an interaction; a frame that loads
  a second page in its window is torn down (one that navigates before its own load shows the other
  page unstopped, holding nothing of the bridge). The residual risk: the HTML is trusted code, and
  what its calls answer can leave in a URL. So whoever saves one for everyone is shown its calls.

## The agent

`apps/web/agent` is the one agent, on eve, served by the app at `/eve/v1`. Its model is the
workspace's (`agent.ts`, read on every call from `ai/models.ts`: an admin picks one the AI
Gateway serves, else Claude Opus 5.5). Its tools: the dataembed tools (`tools/dataembed.ts`, the
agent catalog's, run in process as the session's person), a sandbox per session (`sandbox.ts`: a
Vercel Sandbox once deployed, open network), eve's fetch, the model's own web search, and
`fan_out`, which runs a big job's parts at once as copies of the session, and the workspace's
MCP servers (`connections/workspace.ts`). An automation's run gets neither sandbox nor fetch, and
only the MCP servers its automation names. Its channel
(`channels/eve.ts`) admits only the app; its hooks keep thread history and the session's row
(`hooks/facts.ts`) and its budget (`hooks/budget.ts`). A copilot that starts a job subscribes to
its end (`channels/jobs.ts`, eve's experimental subscriptions) rather than waiting on it: a job's
end posts its own eve token to that channel's route (`AgentPlatform.jobEnded`), which emits
`job.ended` to every session watching it, and each hears the job as `jobs_get` would show it to
its person now (`agent/job-subscriptions.ts`); the thread keeps that notice from the person's
messages. AI is on once the gateway is reachable:
the deployment's OIDC token on Vercel, `AI_GATEWAY_API_KEY` elsewhere.

In `packages/service/src`:

- `agent/platform.ts` is the only module importing eve's client; every call carries a token minted
  for it alone (`agent/eve-token.ts`, HS256 under a key derived from the auth secret, 5 minutes)
  that `agent/eve-admission.ts` admits only for its own session. Tests swap in
  `testing/fake-agent-platform.ts`; `next dev` with `AGENT_MOCK_MODEL=true` runs eve's mock model.
- **Sessions.** A copilot thread or a job is an `agent_sessions` row and one eve session at a time.
  `agent/launch.ts` starts every one: the row, then the eve session with its first message; a
  failure retires what was made. Every tool call reads the row (`agent/session-principal.ts`): a
  retired session, a removed member or a plugin turned off stops at once.
- **Threads** (`thread/threads.ts`): the `threads` namespace, people only. A thread idle a week goes
  on in a new eve session, its history carried over: what it said is ours (`thread_events`, written
  by the facts hook, cleared after `ACTIVITY_VALUES_KEPT_DAYS`). The browser reads a thread only
  from the relay (`thread/relay.ts`), the `threads.events` stream: the contract's `ThreadEvent`,
  history then live, resumed by `lastEventId`. Its route (`api/orpc/threads/events`) outlives the
  rest of `/api/orpc`, and every route ends a stream before its `maxDuration` (`streamsEndAfter`),
  as a drop the browser reconnects from. The panel folds it in one view machine
  (`plugins/copilot/src/thread-state.ts`).
- **Jobs** (`job/jobs.ts`): AI fill and finding records on the web, started by
  `ctx.agent.startJob`, and automations' runs ([copilot.md](./copilot.md)), started by what their
  triggers match. A job acts as the person who ran the action, with that call's scope, under a
  budget by kind (`agent/budgets.ts`: model spend; search and the sandbox aren't counted). Its
  progress is its
  session's activity entries; Cancel stops its eve session and refuses its tools at once.
- **Keeping rows true.** eve's hooks move a row as its turns start and settle, through
  `agent/session-state.ts`, the only writer of its status; `phaseOf` reads a row as starting,
  working, finished or retired (tombstoned). The agent cron (`agent/cron.ts`, every 15 minutes) ends
  a job's eve session once its turn settled, retires stuck starts, purges failed deletes, clears old
  thread history and deletes approvals older than the days activity values are kept.
  `agent/retire.ts` tombstones a row, then ends its eve session after the response. A finished job
  is released (eve session ended, row kept); a deleted workspace's sessions go first.
- **Approvals.** An irreversible call by an API key, a connected app or an agent session becomes a
  sealed, hashed `approvals` row and a `PENDING_APPROVAL` error (`approval/approval-requests.ts`).
  An owner or admin approves it in the app (`approval/approvals.ts`), which replays exactly that
  input as the asker through the feature routers; only the asker reads the result.
  `approval/approval-state.ts` reads a row as one status: pending, expired (by its date, never
  stored), rejected, or approved or allowed with its run (running, succeeded, failed or unknown).
  Who asked is a column per credential (`agent_session_id` with its `user_id`, `api_key_id`,
  `connected_app_id`), set null when that row goes, so a deleted asker reads as gone;
  `requester_label` keeps its name. A card names what a call hits when it's asked (a record delete's
  records by label, sealed like the input) and what its run came to
  (`approval/approval-describers.ts`), and offers approve only while the asker can still act.
  Approving with `always` also writes an `allowances` row for that asker and procedure
  (`allowance/allowances.ts`), keyed by exactly one of its agent session, API key or connected app,
  so it goes when they do (composite foreign keys, cascading). While it stands, the asker's call to
  that procedure runs at once, as its own call past every other check, and is recorded as an
  `allowed` row, `decided_by_user_id` naming who allowed it. Settings lists a key's or app's
  allowances on its row, where an admin revokes one (`allowances.revoke`); a thread's end with it.

**MCP** (`mcp/server.ts`) serves the tools the credential's role and scope allow
(`agent-tools/registry.ts`), but lists only the everyday ones (`LISTED_PROCEDURES` in the agent
catalog) and `tools_search` and `tools_call` (`mcp/tool-search.ts`), which find and call the rest;
the copilot defers the same ones to eve's `eve__search` and `eve__tool`. Instructions are generated
for it (`mcp/instructions.ts`): the guide
to the tools, then the workspace's notes: each workspace plugin's `instructions` as the reader's
layers resolve it (`workspaceInstructions`), so a person's Just-me version reaches only their own
sessions. The copilot's session context ends with the same text;
`apps/web/agent/instructions.md` holds only what is the copilot's own. A call runs through the app
router as the credential (`agent-tools/call.ts`), as on `/api/v1`, and ends ran, held or failed; a
presenter per namespace (`agent-tools/presenters`) shapes the result for a model.
Skills (`skill/skills.ts`) are the step-by-step procedures one task needs (importing, deduping,
enriching, building a plugin, a pipeline review), kept out of the guide, which only names them. One
source feeds both agents: the copilot declares each as a deferred eve skill
(`apps/web/agent/skills`), and MCP serves them under the skills extension
(`io.modelcontextprotocol/skills`: `skills/list`, `skills/get`, a `skill://` resource each) and
through the unlisted `skills_get` for clients without it (`mcp/skills.ts`). `skillsFor` keeps a
skill to credentials whose scope reaches its steps, and a copilot-only one (it needs eve's web
tools) to agent sessions. Workspace plugins add their own `skills`, resolved by the reader's layers
(`workspaceSkills`): a name stays with its first owner (the code's skills, then plugins by age), and
a write that takes a code skill's name is refused. `sessionSkillsFor` is what MCP serves and the
guide names; the copilot gets them from a dynamic eve skill (`apps/web/agent/skills/workspace.ts`).
Workspace plugin `actions` are one templated call each (`plugin/workspace-action.ts` in the
contract): `actions.list` lists them beside bundled ones, and `actions.run` routes a `ws-` plugin id
to `runWorkspaceAction`, which calls the procedure through the app router as the caller, so access,
activity and undo are the procedure's own. Which procedures an action may call is a panel's rule
(`panelCallVerdict`), so an action never calls `actions.run` (open world) and never escalates.
Workspace plugin `profiles` are picked by ref (`<pluginId>/<id>`) and stored on the thread's
`agent_sessions.profile` or the automation's `profile` (copied to each run), or read from MCP's
`?profile=`. `agentInstructions` adds the profile's section after the workspace notes, each turn,
so a removed one says nothing; `sessionConnections` narrows MCP servers by its names. A profile
never changes the tool list.
`screen_show` (`apps/web/agent/tools/screen_show.ts`, schema in `contract/agent/screen-show.ts`) is
listed only in copilot threads and writes nothing: `runScreenShow` checks the object and filter
fields and answers at once; the panel (`plugins/copilot/src/copilot-writes.ts`) acts on the call's
live `done` result and navigates, with `?select=` or `?filter=` that the table view and `ViewHost`
read (a shown filter stays unsaved until **Keep it**).
`agent-tools/agent-surface.test.ts` holds the tool list and both texts to token budgets. When a
tool call ends, the copilot (`plugins/copilot/src/copilot-writes.ts`) passes it to
`useHost().applyAgentCalls` (`apps/web/src/orpc/agent-calls.ts`), which invalidates what its
procedure declares.

## The web app

Paths here are in `apps/web/src`. Workspace pages sit under the slug, `app/(app)/[workspace]`: home
(a workspace without sources sends whoever may connect one to `settings/data-sources`),
`objects/[slug]` (a table, board or chart view), `objects/[slug]/[recordId]`, `sql` (the console:
CodeMirror, loaded with `next/dynamic`), and `settings/*` (AI holds the agents' model, API keys,
connected apps and approvals). Each page gates itself with `requireMember`, or `requireReader` where the public demo shows it too. `app/(auth)` has
sign-in, invitations and OAuth consent, `app/(operator)` the operator's waitlist; `lib/agent` serves
the site to agents (Markdown, `llms.txt`, JSON-LD). The site pages (about, contact, privacy, terms)
are Markdown in `apps/web/content/pages`, through the docs' fumadocs-mdx pipeline.

**Others' changes.** `components/app/follow-activity.tsx`, in the workspace layout, reads the
newest data change every ten seconds while the page is in view and, when it moved, reads records,
activity, jobs and automations again: what a teammate, an automation or an outside agent changed
shows up, and a frame panel gets it as its `invalidate`.

**The cache.** Server components prefetch through the router in-process (`orpc/server.tsx`,
`orpc/hydrate-queries.tsx`); the browser reads with TanStack Query and oRPC's utils
(`orpc/client.ts`), and every write is a mutation. The MutationCache (`orpc/query-client.ts`)
applies a mutation's declared `invalidates` once it settles, failed or not, and keeps it pending
until its reads land. A mutation's options hold only its own (navigation, a toast, a stored record
put into the read that shows it, that read in `meta.updated`); a failure is a toast unless
`meta.errorToast` is false. Pending record values aren't written into the cache: the grid, the
record page and the record sheet show every pending `records.update` over their read, derived from
TanStack Query's mutation state (`components/records/optimistic-writes.ts`), so a refused save
disappears with its mutation and a settled one gives way to its read. A refusal saying a table
changed reads objects again; while `objects.list` says a table sync is
under way it is read every two seconds, and everything else of the objects once it lands.

**The database client.** The grid is `@repo/datagrid` (`components/records`); a reference links to
the record's page, which the `@modal` intercepting route shows in a sheet over the page, Back and
another page closing it (`app/(app)/[workspace]/@modal`);
export runs in the browser, capped at 50,000 rows (`lib/export-rows.ts`); CSV import maps columns
in the browser and sends batches, each checked then imported as checked
(`components/records/import/import-run.ts`); charts read `records.aggregate`
(`components/charts`). Forms use the kit
in `packages/ui/src/lib/form.ts`.

## The Mac app

`apps/desktop` is an Electron shell around the deployed web app, as kyh/init's is: a main process
(`src/main`), a sandboxed preload (`src/preload`), bundled by electron-vite and packed by
electron-builder. Its windows load `https://www.dataembed.com`, or `http://localhost:$PORT` under
`pnpm dev:desktop`, with no screens of their own. A web deploy reaches every installed copy at its
next page load; the shell changes only with a release. Paths here are in `apps/desktop/src/main`.

- **The windows** (`windows.ts`, `navigation.ts`). `main` opens on `/workspaces`; File → New Window
  (⌘N, macOS only: Windows and Linux have no menu) opens another on the front window's page (on `/workspaces` when that page isn't ours),
  labelled `window-N` with the lowest N free, and each label comes back where it was
  (`window-place.ts`, kept in the app's data folder). A menu item, a link or a notification acts on
  the front window: the focused one, else `main`, else any. Every web contents is pinned as it is
  made: our origin and the apex that only redirects to www load in it, compared
  by origin, never by prefix; anything else is refused in place, a frame's navigation too, so a
  plugin's frame can't send the person anywhere unasked. Only a new-window request
  (`target="_blank"`, `window.open`) for a web page or `mailto:` reaches the system, so an off-site
  link must open in a new tab (`SiteLink` does). An origin the web app embeds must be allowed
  there. No page opens a window of its own or a webview, or gets a device permission, and a download
  is the web app's own (an export, a blob it made) or nothing. A main-frame load that couldn't reach
  the server (offline, refused, unresolved) is loaded again every 2 s until it does, unless the window
  navigates elsewhere first, and View → Reload (⌘R) is the way back from any other failure. The renderer is `contextIsolation` +
  `sandbox` with no node; Chromium is the engine on every Mac, so the floor (macOS 13.3) is
  electron-builder's `minimumSystemVersion` alone. The updater doesn't check it, so raising it later
  strands older Macs on their version.
- **The session.** The app signs in like a browser: the better-auth cookie and the site's storage
  sit in its own Chromium profile, apart from any browser's; a dev launch is "Dataembed (Dev)",
  with a profile of its own. To the server it is a session like any tab, on `/api/orpc` with the
  cookie.
- **The desktop bridge.** The web app reaches the shell only through
  `apps/web/src/lib/desktop-bridge.ts`, over `window.desktopBridge`, one function per command
  and one `on…` per event as Electron's context-isolation guide asks, which the preload sets only when the page's origin is the web app's, and is inert outside the app. Its
  names are `@repo/contract/bridge/desktop-shell` and its shapes
  `@repo/contract/bridge/desktop-shell-schema`, imported by both sides: the commands
  `update_state`, `check_for_updates`, `download_update`, `install_update`, `bridge_state`,
  `pair_bridge`, `unpair_bridge`, `discover_databases`, `notify` and `take_connection`, and the
  events `update-state`, `bridge-state`, `connection-link` and `menu-action` (Settings…, ⌘, sends
  `open-settings`, which opens the workspace's settings from inside one; Bridge… sends
  `open-bridges`). Main answers a command only from a window's top frame on our origin
  (`index.ts`), so a sign-in provider's page or a plugin's frame gets nothing, and `pair_bridge`
  claims from that origin. `desktopAnswerSchemas` says which shape each command answers: main's
  answers are typed against it and the page parses every answer and event with it, and main parses
  every argument. Installed copies lag the deployed web app, so the page asks for each function by
  name: a command a shell predates answers its fallback (null, or an error state) and an event it
  predates never fires, so a new one never hides the bridge from an older copy. Renaming or
  dropping a command or an event still breaks them.
- **The bridge in the app** (`bridge.ts`). It is `@repo/bridge`'s relay, the one `pnpm bridge`
  runs, serving the workspace's local sources on this Mac while the app is open: its pairing in a
  0600 file in the app's data folder, the passwords the server hands over in a file there sealed
  with Electron's `safeStorage` (whose key the Keychain holds; a 0600 file where the system has
  none), then `~/.pgpass` (`passwords.ts`). Its tunnels end on unpair, a new pairing or quit, an
  idle one after 10 minutes and a pooled connection after one, and `/api/bridge/stop` is told as
  the app quits, as the CLI does. A 401 or 403 ends it as revoked; a 426 says to update the app.
  The relay runs in its own Electron utility process (`relay-process.ts`, entry `src/relay`), never
  in main, so a hung driver or a crash stops the bridge and not the windows; a crash shows as the
  bridge's error. Main and the relay speak JSON-RPC 2.0, one line a message over the process's
  port, with requests both ways (`src/relay/rpc.ts`, the peer kyh/idlebiz's shell and server
  speak over stdio; the names and shapes in `src/relay/protocol.ts`): main asks it to relay a
  pairing or stop, it asks main for a password to keep or look up, since `safeStorage` is main's
  alone, and tells it each status.
- **Notifications** (`notify.ts`, `notices.ts`, `components/app/desktop-notifications.tsx`). The
  web app decides what is worth one: a workspace page in the app looks every 30 s, in the
  background too, at the pending approvals (for whoever may approve) and the automation runs that
  ended, and asks for each new one, the first look only learning what is there. The person's switch
  is in the user menu, in the app's storage. The shell decides whether it shows: only while no
  window has the focus, the page's path on our origin, plain text in `NOTICE_LIMITS`, five a minute,
  each tag once for 25 hours (every window on a workspace asks for the same). A click opens the path
  in the asking window. macOS's own setting wins: the OS drops what it turned off.
- **Links** (`links.ts`, the protocols in `electron-builder.yml`, `open-url` on macOS and a second
  launch's arguments elsewhere, through the single-instance lock). `dataembed://acme/x` opens
  `/acme/x` in the front window, through `navigation.ts`'s `route`, so nothing off our origin. A
  `postgres://` or `postgresql://` link is a connection string with a password: it never enters a
  URL or a log. The shell holds it (5 minutes, taken once by a page of ours) and sends
  `connection-link` with no payload; the workspace layout's `DesktopConnectionLink` takes it on that
  event and as it mounts (a link that launched the app arrives before any page listens), keeps it in
  memory, and opens Settings → Data sources with the plugin's connection form filled from it
  (`DataSourceFormProps.pasted`).
- **Bundles.** macOS ships as the owner's signed and notarized universal DMG, and a zip installed
  copies update from. `electron-builder.yml` also packs Windows (NSIS, per-user); the app targets
  no Linux. Native builds run only on the owner's machine (`pnpm release`), never in CI.
- **Updates** (`updater.ts`, electron-updater). Off in a dev launch and in any build without
  `app-update.yml`, which electron-builder writes from `publish`. The shell checks once as it
  launches; a page reads what it found (`update_state`) as it loads, so a reload never asks the
  feed. The state is only what a page shows, and a failed check changes nothing, so the launch's
  failure (offline, say) shows nowhere. Check for Updates… answers in a native alert, since the
  window may hold no page of ours (blank offline); an update it finds shows in
  the page. The download and the restart each wait for a click, and the updater installs only a
  newer version whose zip matches the feed's SHA-512 and whose app carries the same Developer ID
  signature as the one running. The feed is `latest-mac.yml` on kyh/dataembed's latest GitHub
  release (`publish` is electron-builder's GitHub provider), naming the one universal zip.
  `/download/mac` redirects to that release's DMG, asking GitHub's API at most every few minutes,
  or to the releases page when it names none. A release is `pnpm release`
  ([desktop-release.md](../operations/desktop-release.md)).

## Demos

Demos live in our own database, as schemas beside `public`. The `demos` plugin declares each one, with its SQL, its records (`data.json`, written by
`scripts/refresh.ts` from the public source) and its **template**: a workspace document written over slots plus `bindings` from its
roles to the demo's tables and columns (`plugins/demos/src/<id>/template.json`). `dataSources.connectDemo`
(admin) builds the workspace's schema and login role there through the app's own connection, both
`demo_<hash>_<id>`, with a password derived from the workspace id so racing builds agree
(`demo/demo-database.ts`, `demo/demo-sql.ts`). A build revokes what `PUBLIC` may do in `public`
and the database, so the role reads its own schema and nothing of ours. It is then an ordinary
`read_write` source with `demo_built_at` set, which opens from `POSTGRES_URL` as it is now (host,
port, `sslmode`, a pooler's `.tenant` suffix), never from what it stored. The
sync that creates its first objects installs the template in that transaction
(`demo/demo-template.ts`): bindings resolved to the new objects and fields, then the document
applied as any other is (`applyWorkspaceDocument`), as `setupWorkspace`, which logs no activity
and so never replaces a plugin, arrangement or theme everyone already has.
A template the workspace can't take (its board's plugin is off) fails that sync with the reason,
and the next one tries again. The registry checks every template at load: each slot filled, the
bound document valid, its plugins' manifests valid, its views' types declared.

The **public demo** (`demo/public-demo.ts`) is City requests in a workspace of its own,
`PUBLIC_DEMO_SLUG`, with no members, on a `read_only` source. A cron compares what it was built from
with what this deploy ships and, when they differ, builds a new one aside and swaps it in, so new
records reach visitors without a step by hand. `allowVisitors` answers what says `visitors: true`
(its reads and `threads.*`) with no session, as role `visitor`, rate-limited by address; every
other procedure refuses as it does anywhere. A visitor's copilot threads belong to their browser, by
an id in a signed cookie (`thread/visitor-threads.ts`). Their sessions act as `visitor_session`
(`agent/session-principal.ts`): tools that are the visitors' reads (`VISITOR_TOOLS`), a guide of their
own, and a model held to small calls with the vendor's search dropped (`ai/visitor-model.ts`). The
day's budget is checked at each message and by the budget hook (`demo/public-demo-spend.ts`); a
rebuild carries what was spent. The app shows it in the ordinary shell: `useMayCall`
hides what a visitor may not do, a panel that says `membersOnly` is left out of its layouts, and a
view's changes stay in the browser. `/demo` opens it.

Every build and drop changes the same rows of the catalog (the database's and `public`'s grants), so
those statements run last, one build at a time (`inTurn`); two at once fail in Postgres.

A template reads only through slot-bound records reads, never SQL, so it installs on any
workspace whose objects fit. Aggregate rows carry `group1…` and `measure1…` beside the slug-named
columns, so a template never names a column it can't know.

## The workspace document

`workspaces.export` (`workspace/workspace-document.ts`) reads Everyone's config into one document
by slug: objects, fields, views (layers resolved, options' fields as slugs), the shell's, home's
and keyed record pages' arrangements, the theme and workspace plugins. `workspaces.install`
(admin) binds slots, upgrades the format, then resolves every object, field, view and plugin
before its first write, so a bad document changes nothing. Each part then goes through the
procedure a person uses (`updateObject`, `updateField`, `saveViewForEveryone` or `createView`,
the plugin and layout layers), so every change logs activity and undoes, except a view it
created, which stays until deleted, as any created view does. A view or plugin of the same name or
id is replaced; anything the document leaves out is kept.

## Tests and checks

- `pnpm verify`: typecheck, lint (every rule an error), format, knip (nothing exported, listed
  or kept that nothing uses), and `node:test` in every package, `apps/desktop`'s too.
- Suites needing Postgres run on `TEST_POSTGRES_URL`, which `pnpm db:start` writes, and skip
  without it; with `CI` set they throw instead (`testing/db-suite.ts`). Connected
  sources use `TEST_DATASOURCE_URL`; demos build in the test database itself. Fixtures are in
  `testing/`: a throwaway workspace with the Sales tables (`testing/workspace.fixture.ts`), the
  router as a principal (`testing/router-client.ts`), the fake platform.
- Contract tests pin access meta, invalidation targets, procedure names and outputs
  (`@repo/contract/access.test.ts`, `@repo/contract/index.test.ts`).
- CI (`.github/workflows/ci.yml`) runs the gate, a schema push with `push:check`, the build and
  the smoke (`apps/web/scripts/smoke.ts`). `pnpm agent:smoke` runs one real thread, for the owner only.
