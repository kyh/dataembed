# Decisions

Each is a choice a change could quietly undo, then why it stands. Changing one is a decision for
the owner: say so before you do.

- **Postgres only.** Reads, writes, introspection, DDL, the SQL console and the sample speak one
  dialect; a second engine would double each.
- **Product words everywhere, field and workspace included.** Prose, code, the database and tool
  names say the [glossary](./glossary.md)'s word (`fields`, `Field`, `fields_update`; `workspaces`,
  `workspace_id`), spelled by [naming.md](./naming.md): a second word for one thing is a
  translation every reader and every agent pays for. A library's noun is mapped where we configure
  it (`auth/auth-schema.ts` gives better-auth's organizations and consents our `workspaces` and
  `connected_apps`), so it reaches no other code.
- **Naming departs from tamery's rules where they'd cost more here**: collection namespaces are
  plural, as the MCP tools agents call (`records_list`); `delete`, not `remove`, since a contract
  key is an object key, where `delete` is no reserved word (`remove` is for membership); a pure
  derivation is `xOf`, apart from a verb that reads or acts; schemas are zod, every output
  declared; ids default to uuid v4, since Postgres has no `uuidv7()` before 18 and a raw-SQL insert
  needs the default; a write that can take several items takes a batch, where tamery's create and
  remove take one, so a bulk edit is one call and one tool in the agents' budget; folders follow
  init's layout, a namespace's router beside its service code.
- **Every table is browsable on connect.** Dataembed is a client for the database as it is; hiding
  a table only declutters, since access control belongs to the source's role.
- **Values live only in source columns.** Our database holds config and the activity log, never a
  copy of a row, and the Mac app keeps none on the device: the customer's Postgres is the one
  truth, with nothing to sync or drift, and a lost laptop holds no offline copy to wipe.
- **Activity is best effort, after COMMIT.** Our database can't join the source's transaction, and
  a write the source committed must never report failure; config writes log in their own.
- **Undo writes `before` back, guarded by `after`**, and never undoes record creates or deletes,
  an import's inserts or schema changes: their inverse would destroy or invent data.
- **Activity covers data and the config members shape** (views, layouts, workspace plugins, field
  and object settings), not admin settings: a plugin's enablement and settings and a data source's
  name and schemas. Those are admin-only and set back in Settings, and enabling a plugin or adding a
  schema cascades (sections, field types, synced objects), so writing `before` back wouldn't undo
  it. An object's key isn't logged either: it's set once (`objects.setKey`, irreversible), so
  there's no `before` to write back.
- **Activity values are cleared after 90 days** (`ACTIVITY_VALUES_KEPT_DAYS`, the daily
  `activity-prune` cron, layer and view snapshots too): customer data belongs in its own database.
- **Layers: defaults < Everyone < Just-me**, for views, layouts and workspace plugins alike, so
  every customization reads and resets one way. A click writes Just-me; Save for everyone and view
  create, rename, reorder and delete are admin-only.
- **No revisions or compare-and-set on layers.** The last write to a path wins and undo goes
  through the activity log; Just-me clicks save best effort (a page exit doesn't wait for
  them: a lost width costs little) and are logged for their owner alone.
- **Scopes are read < write < admin**, the same for API keys, connected apps and agent sessions,
  each including the one before; a new key starts at write, enough for an agent's everyday work.
- **Undo first, approve what can't be undone.** Reversible writes run at once with Undo; an
  `irreversible` call from anything but a person's session waits for any admin: one gate for all.
  An admin may allow one requester one tool for good (a thread or job: until it ends; a key or
  app: until revoked), and its calls still pass that gate, logged as approvals it ran.
- **Parity by construction.** `callers: "agents"` makes a procedure an MCP and copilot tool, both
  built from the one agent catalog: no hand-written tool can drift from the contract.
- **AI only through eve, its models through the AI Gateway.** One agent runs every AI job, on any
  provider's model the gateway serves (a workspace's admins pick it): no provider's agent platform
  holds our sessions, tools or history.
- **The host sets every session's budget** (thread $5, fill ≤$50, find_records $10), a hook against
  the model spend eve records (search and the sandbox aren't counted), and only a person's action
  starts a job: the deployment pays, so nothing spends it unasked.
- **`agent_sessions.user_id` has no foreign key**: a deleted account's tombstoned sessions keep
  their person, whose eve token the agent cron needs to end their eve sessions.
- **Workspace plugins are data**: a UI spec of our catalog or a sandboxed frame, with no server
  code, so a workspace never runs code on our servers; bundled plugins are compiled in.
- **The UI spec catalog only grows** (`uiNodeSchema`): a node or a prop is never renamed, removed
  or tightened, since a stored spec carries no version and must keep parsing; a node a build can't
  draw is salvaged in place.
- **The workspace slug is in the input**, never a header: one resolution path for sessions, keys,
  apps and agents, and every URL and call names its workspace.
- **Outputs are zod schemas**: oRPC strips undeclared keys, so a secret can't leak through a spread.
- **Invalidation is declared on the contract**: the MutationCache and the copilot apply the same
  `invalidates`, so no mutation hand-picks what to refetch.
- **Tenancy by composite foreign keys**: `(workspace_id, id)` between workspace tables, and no
  workspace id from input, so a row can't point across workspaces. The `set null` links
  between workspace tables are single-column (overview.md, Our database) and are written only
  from resolved rows.
- **Production's schema takes only additions without the owner** (`pnpm db:push-remote`,
  `packages/db/scripts/push-plan.ts`): drizzle-kit pushes one statement at a time in no
  transaction, and nothing undoes a drop, a rename or a changed column, so those wait for the
  owner's `pnpm db:push-remote --unguarded`, read from its dry run first. It refuses without a
  terminal, so no agent's shell reaches it, whatever its permission rules let through. An enum
  change that only adds values (`alter_enum`) passes; one that drops a value (`recreate_enum`),
  like every kind not listed, is refused.
- **Hosted on Vercel only** (`apps/web` is the project root, crons in `vercel.json`): one
  deployment target to keep working. The Mac app's releases too: its DMGs and update archives sit
  on a public Vercel Blob store at `desktop/<version>/<file>`, never overwritten (the feed carries
  each archive's signature, which new bytes would fail), and `apps/web` serves the feed and the
  download link.
- **The Mac app is a shell, not a client**: one window on the deployed web app, with no screens of
  its own. One view layer: a deploy reaches every installed copy at once, and no second frontend
  drifts from the first.
- **The Mac app acts as the person's session**: it signs in like a browser, the better-auth
  cookie in its own WebKit store. To the server it is a tab, so it needs no credential kind, scope
  or approval rule of its own.
- **The Mac app's bridge never drops a shape a shipped shell speaks**: an installed copy answers
  the commands and sends the events and `UpdateState` it was built with for as long as it is
  installed, while the web app it loads is always the latest, so the web side renaming or dropping
  one breaks every older copy.
- **The URLs a shipped Mac app calls never change**: the origin `https://www.dataembed.com`, the
  page it opens on `/workspaces`, the feed `/desktop/latest.json` and the download `/download/mac`.
  A build calls them for as long as it is installed, and a copy that loses its feed never updates
  again.
- **Publishing a Mac release is the owner's alone** (`pnpm desktop:release --publish`, then the
  push of `apps/web/src/lib/desktop-release.json`). That push offers the version to every installed
  copy, and the updater installs only a newer one, so a bad release can't be taken back, only
  followed by a higher version.
- **Invite-only.** Unset `OPERATOR_EMAILS` fails closed on Vercel and open locally, and an
  operator acts only once verified, so a deployment never opens by accident.
- **Data-source access is `read_only` < `read_write` (default) < `schema_write`**: schema changes
  need their own grant, so raising it is `updateConnection`, irreversible (meta can't key on input).
- **Data sources need verified TLS in production** (`disable` is for development): credentials and
  rows cross the internet.
- **Customer SQL is read-only by the server's rules**: one statement in a `READ ONLY` transaction
  that always rolls back, on its own connection, with no check of ours first: what Postgres refuses
  (a second statement, a write) is its error, worded plainly. The source's role is the real limit,
  so any member with read scope may run it.
- **The sample is a schema and a role per workspace** on a server of its own, at `schema_write` (a
  safe place to try DDL), kept after a workspace connects its own, never rebuilt; local for now.
- **Small by choice**: a hand-rolled UI spec renderer (no `@json-render`), charts as a core-views
  view type (no new package), client-side export capped at 50,000 rows.
- **Lint is ultracite's presets plus landmines, every rule an error**, so an agent's shortcut
  (a mock, a sleep, a narrated diff, a written return type) fails the gate rather than review.
  The config's exceptions, each for a reason a directive can't carry:
  - `anti-slop/require-safety-comment-for-type-assertion` is off: it demands a `// SAFETY:`
    comment that `no-comments` forbids. Casts are flagged instead by
    `typescript/consistent-type-assertions` (`never`), whose disable directive carries the proof.
  - `no-await-in-loop` is off: sequential awaits in loops are deliberate (rate-limited source
    reads, ordered writes).
  - `sort-imports` is on for the names inside braces only (`ignoreDeclarationSort`): oxfmt's
    `sortImports` orders the declarations but not their specifiers.
  - `unicorn/filename-case` is off in `apps/web/agent/tools/**`: eve names a tool after its file
    and replaces a built-in only through its own slot (`read_file.ts`), and a directive can't reach
    a rule about a path.
  - `plugins/**` and `packages/field-types/**`, both written on the plugin API, may not import
    the app, a plugin, core's field types or Next (`boundaries.test.ts` holds what lint can't:
    exports, dependencies, versions).
  - `no-fixed-sleep` and `no-flake-masking` allow exact counts in six test files: tests proving
    that nothing arrives within a window (the frame bridge, the filter menu's debounce), that a
    real Postgres times out (`pg-proxy`, the driver patch), and two hang guards, which in
    `node:test` lower a timeout from none rather than raise it.
- **Packages export named entrypoints and folder namespaces, never `./*` to `src`**: a new
  top-level module of `contract`, `service` or `db` adds its line to `exports`, so what a package
  offers is a choice, not every file it happens to hold.
