# Decisions

Each is a choice a change could quietly undo, then why it stands. Changing one is a decision for
the owner: say so before you do.

- **Postgres only.** Reads, writes, introspection, the SQL console and the sample speak one
  dialect; a second engine would double each.
- **Query and write, never DDL.** dataembed reads and writes rows in a data source; it never
  creates, alters or drops anything there. The schema is the team's, changed with their own tools
  (migrations, `psql`), and a sync picks it up. So no access mode reaches the schema, no procedure
  compiles DDL, adding a field means adding a column elsewhere, and `sql.execute` refuses any
  statement past rows (below). The one exception is the sample, which we build ourselves.
  Before a run commits, it is also rolled back if it wrote any catalog row the role can read,
  which catches DDL that reports `SELECT` (SELECT INTO, a function that runs DDL). A function
  that drops something leaves no row to see, so the hard boundary is the connection's role, and
  dataembed connects only as one without DDL rights (`postgres/ddl-rights.ts`): not a superuser,
  owning nothing (database, schema, table, function, type, sequence), with no `CREATE` on the
  database or a schema, no CREATEROLE or CREATEDB. Connecting and changing a connection refuse
  any other (`ddl_rights`, with the SQL for one that passes); a test or a sync that finds a role
  has gained one fails the connection until a test passes. Local sources too: one rule. The
  sample logs in as a role that owns nothing; another, which can't log in, owns its schema.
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
  truth, with nothing to sync or drift, and a lost laptop holds no offline copy to wipe. The one
  thing that passes through is a local source's messages: statements going out, the rows they
  read coming back, each `bridge_frames` row deleted by the read that takes it (one left untaken,
  its tunnel's other end gone, goes at its bridge's next poll after two minutes, or with the daily
  prune), never kept or read for what it carries.
- **The agent runs online; a local source's statements run on its computer.** As the Claude app
  has cloud and local sessions, a source is in the cloud (the server connects to it) or local, on
  a computer whose bridge serves it: the Mac app ("Use this Mac") or `pnpm bridge` on a server.
  Everything else stays in the cloud: the copilot, MCP agents and jobs (eve), metadata,
  permissions, layers, activity, Undo and approvals. What moves is only execution: the server
  compiles each statement (every identifier ours, every value a bound parameter) and the bridge
  runs it on its own connection and answers the rows; it never builds SQL. Whole tool calls never
  move to the computer, because what they decide lives in our database. A local source whose
  computer is away refuses every caller at once ("Warehouse is on Kim's MacBook, which is
  offline"), and an automation on it waits with its changes queued.
- **A bridge runs statements, not bytes.** A tunnel is one connection on the bridge's computer
  holding one transaction: `begin` (login and mode, never a password), batches of statements, then
  commit or close (`@repo/contract/bridge/bridge-protocol.ts`). What a transaction asks in one tick
  goes as one batch with its `begin`, so a read is one round trip, against about eight when
  postgres.js spoke the wire protocol through the relay; a read-only one ends by closing, with
  nothing to wait for, and a write waits for its COMMIT, a lost one reported as lost. The
  record service, the console, counts, structure and sync run unchanged above `runTransaction`'s
  driver (`postgres/transaction.ts`). A read-only source's connection there refuses writes
  whatever a transaction says. Every call names its protocol (`x-dataembed-bridge-protocol`): an
  older bridge gets a 426 saying to update it, and its sources say so, never a hang. Our database
  is the relay because a Vercel function can't hold a connection to a desktop: polls stream frames
  woken by LISTEN/NOTIFY, posts answer them.
- **A bridge is a computer, not a target; pairing it is the approval.** One bridge serves every
  local source routed to it, each by the host, port, database and user its `begin` names: any URL
  that computer reaches (localhost, a private or VPN address, a Tailscale name, a tunnel's local
  port), with nothing built for any one tool. The computer resolves the host and refuses
  link-local (a cloud machine's metadata service), multicast, broadcast, unspecified and reserved
  addresses, for every address a name resolves to; anything else it reaches is what it is for.
  So pairing is the consent: the person at the computer runs `pnpm bridge` (or clicks Use this Mac
  in the Mac app, in their own session) and an owner or admin confirms the code it shows; from
  then on the workspace's admins may route any database that computer reaches through it, as Tamery
  runs any saved connection. A computer asks with the hash of a secret it keeps, so the link it
  opens claims nothing; the code is that hash's, for a person to compare with the terminal. A
  bridge acts for the member who paired it while they stand; pairing and revoking are owners' and
  admins', and agents' asks wait for an approval, as for API keys.
- **A local source's password is kept on its computer, asked for when the database wants one.**
  The server stores none (`secrets` stay null), so it can't sign in, which is why writes run there
  too. The bridge signs in with the password it keeps for that login (sealed with `safeStorage` in
  the Mac app, the CLI's 0600 file), else `.pgpass`, else none; when the database asks for one it lacks, the
  tunnel closes `NEEDS_SECRETS` and any browser asks the person for it. What they type (there, or
  in the connect form's password, optional for a local host) crosses our server once, on its way
  to that bridge over the relay, a frame deleted by the read that takes it, and is kept only
  there.
- **Activity is best effort, after COMMIT.** Our database can't join the source's transaction, and
  a write the source committed must never report failure; config writes log in their own.
- **Undo writes `before` back, guarded by `after`**, and never undoes record creates or deletes,
  an import's inserts or SQL runs: their inverse would destroy or invent data. A seed's
  records are the one exception: made-up test data, so its undo deletes them, refused whole once
  any was changed since in dataembed (someone's work is then in it).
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
  each including the one before; a new key starts at write, enough for an agent's everyday work. A
  role caps them: viewers read, members write, owners and admins admin. What a person does for
  themselves alone (`forOneself`: their own view, layout and saved-query changes and their undo,
  their own apps, leaving) their own session may whatever its role, so a viewer keeps Just-me
  tweaks and can always leave, while a read credential still never writes.
- **Undo first, approve what can't be undone.** Reversible writes run at once with Undo; an
  `irreversible` call from anything but a person's session waits for any admin: one gate for all.
  An admin may allow one requester one tool for good (a thread or job: until it ends; a key or
  app: until revoked), and its calls still pass that gate, logged as approvals it ran. Over MCP, a
  held call from an owner's or admin's credential to a 2026-07-28 host that opens URLs is a
  URL-mode elicitation of Approvals, once per call, and its retry answers the approval, never a
  second call: the person still approves signed in. Not a form-mode Approve: what a host answers a
  form is the client's word, so any client could approve its own agent's call.
- **Parity by construction.** `callers: "agents"` makes a procedure an MCP and copilot tool, both
  built from the one agent catalog: no hand-written tool can drift from the contract.
- **List the everyday tools, find the rest.** Every tool's schema up front cost an owner's session
  ~38k tokens (a default key's ~22k), most of it for settings work a session rarely does. MCP and the copilot list a dozen
  (`LISTED_PROCEDURES`: records, SQL reads, activity, approvals, about 5k tokens) and reach every
  other tool by search, so parity holds while what a session reads first stays small. Per-key
  tool sets were the alternative: they cost a column, a consent screen and a choice nobody can
  make well when creating a key.
- **Agent work through eve, every model through the AI Gateway.** One agent runs every thread,
  job and automation run, on any provider's model the gateway serves (a workspace's admins pick
  it): no provider's agent platform holds our sessions, tools or history. An editor's one-shot
  assist (the SQL console's completion, edit and fix, Ask AI filter) has no tools and no turns to
  hold, so it calls the gateway directly with `generateText` (`ai/one-shot.ts`): a quick model for
  completion, the workspace's for the rest, its output capped in tokens. It is refused as a
  session would be (AI off, the copilot plugin off) and metered the same way.
- **The host sets every session's budget** (thread $5, fill ≤$50, find_records $10, an
  automation's run $2), a hook against the model spend eve records (search and the sandbox aren't
  counted); a one-shot call's cap is its output tokens. AI use is the workspace's to pay for:
  `ai_spend` records each increase of a session's cost as eve records it, and each one-shot call's
  as the gateway reports it (else its listed price times its tokens), by feature; `ai.usage` sums
  it by month. So a job starts only from a person's action or an automation a person set up: an
  agent's create, change or resume of one is irreversible, held for an approval, since nothing
  undoes what it would spend.
- **`agent_sessions.user_id` has no foreign key**: a deleted account's tombstoned sessions keep
  their person, whose eve token the agent cron needs to end their eve sessions.
- **An automation runs one run at a time and never wakes from its own runs.** What arrives while
  one works waits in its queue (a record change as ids and field ids, never its values; a webhook's
  body as it came, until its run starts) for the next, so a
  bulk edit is one run, not hundreds; changes an automation's run makes wake no automation, so
  no chain of them can loop or fan out. A run treats what it reads as data, has no sandbox or
  fetch, and reaches only the MCP servers its automation names.
- **A workspace MCP server's credentials never pass through a model**: people add and change
  servers (admins), agents only list them; headers are sealed like a source's password and read
  for each connection, never kept in a session.
- **Others' changes reach an open page by polling**: the workspace layout reads the newest data
  change every ten seconds while in view and reads records, activity and jobs again when it moved.
  No socket or LISTEN: serverless functions hold no connection, and one small read is enough.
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
  each zip's SHA-512, which new bytes would fail), and `apps/web` serves the feed and the download
  link.
- **The Mac app's shell is Electron, as kyh/init's is** (owner decision): one engine, Chromium, on
  every Mac, and one shell layout across the repos. Its bridge is `@repo/bridge`'s relay, so the
  CLI and the app run the same code against a database.
- **The Mac app is a shell, not a client**: windows on the deployed web app, with no screens of
  its own; what it does natively (more windows, notifications, links) the web app asks for or
  takes over the bridge. One view layer: a deploy reaches every installed copy at once, and no
  second frontend drifts from the first.
- **The Mac app acts as the person's session**: it signs in like a browser, the better-auth
  cookie in its own Chromium profile. To the server it is a tab, so its pages need no credential kind,
  scope or approval rule of their own. Its bridge is the exception, and only a bridge: a bridge
  credential, as `pnpm bridge` holds, which runs the statements of the local sources routed to it
  and nothing else.
- **The Mac app's bridge never drops a shape a shipped shell speaks**: an installed copy answers
  the commands and sends the events and `UpdateState` it was built with for as long as it is
  installed, while the web app it loads is always the latest, so the web side renaming or dropping
  one breaks every older copy.
- **The URLs a shipped Mac app calls never change**: the origin `https://www.dataembed.com`, the
  page it opens on `/workspaces`, the feed `/desktop/latest-mac.yml` and the download
  `/download/mac`.
  A build calls them for as long as it is installed, and a copy that loses its feed never updates
  again.
- **Publishing a Mac release is the owner's alone** (`pnpm desktop:release --publish`, then the
  push of `apps/web/src/lib/desktop-release.json`). That push offers the version to every installed
  copy, and the updater installs only a newer one, so a bad release can't be taken back, only
  followed by a higher version.
- **Invite-only.** Unset `OPERATOR_EMAILS` fails closed on Vercel and open locally, and an
  operator acts only once verified, so a deployment never opens by accident.
- **Data-source access is `read_only` < `read_write` (default)**: raising it is
  `updateConnection`, irreversible (meta can't key on input). Neither reaches the schema.
- **Data sources need verified TLS in production** (`disable` is for development): credentials and
  rows cross the internet. A local source may turn it off: the bridge's computer connects to its
  database on a network it reaches (a VPN or tunnel encrypts its own hop; a local listener often
  speaks no TLS), and what crosses the internet is the bridge's HTTPS and our database's TLS.
  With `verify-full`, the bridge checks the certificate itself, against the source's CA.
- **Customer SQL reads by default and writes rows on purpose.** `sql.query` runs one statement in
  a `READ ONLY` transaction that always rolls back, with no check of ours first (what Postgres
  refuses is its error), so any member with read scope may run it. `sql.execute` runs a script in
  one transaction, all or nothing: irreversible (an agent's or key's run waits for an admin), one
  activity entry with no undo. Its reach is classified from lang-sql's tokens
  (`sql/statement-kind.ts`): rows need write and a source that allows writes; anything past rows
  (DDL, `GRANT`, `SELECT … INTO`, `DO`, `CALL`…) is refused for everyone before it starts, and
  each command tag Postgres reports is checked before the commit, so a statement classified too
  narrowly still can't change the schema. Each runs on a connection of its own, so no transaction
  spans requests (a BEGIN in one, its COMMIT in the next): a serverless instance holds no
  connection between them. The source's role is still the real limit: a function a SELECT calls
  runs with its rights, which is why a role with DDL rights can't connect (above).
- **A filter may hold a person's own SQL, in reads only.** A condition is a field's, compiled from
  our metadata with every value bound, or a Postgres boolean expression (`{ sql }`). Lists,
  counts, aggregates, views and exports take one; no write does (`sql-condition.test.ts` walks
  every write's input, and the writer compiles no filter). It runs in the read's `READ ONLY`
  transaction, in parentheses on lines of their own, after Postgres has parsed it alone
  (`withSqlConditions`), so its mistakes are its own and never read as drift. `;`, `$1` and `?` are
  refused anywhere, as Tamery does, and so are parentheses that don't balance outside quotes. One
  saved in a view for Everyone runs for every member who opens it, and on its public link: equal
  power, since any member may run any read in the SQL console.
- **A public view link is the one way records leave without an account.** Publishing is
  `irreversible` (a person confirms; an agent's call waits for an admin), revoking is reversible.
  The page (`/share/<token>`, noindexed, counted per client address) reads the view as everyone
  sees it, fresh on every visit through the record service, as its publisher with the read scope:
  a publisher no longer an admin, an expiry or a revoke closes it, and our database keeps none of
  its rows. It shows values and field labels only, never a record's id, the workspace or the
  filter that chose them.
- **The sample is a schema and two roles per workspace** (one owns, one logs in) on a server of
  its own, at `read_write`,
  built by us with the server's admin login, kept after a workspace connects its own, never
  rebuilt; local for now.
- **Small by choice**: a hand-rolled UI spec renderer (no `@json-render`), charts as a core-views
  view type (no new package), client-side export capped at 50,000 rows.
- **Lint is ultracite's presets plus landmines, every rule an error**, so an agent's shortcut
  (a mock, a sleep, a narrated diff, a written return type) fails the gate rather than review.
  The config's exceptions, each for a reason a directive can't carry:
  - No preset rule is turned off. A cast is refused by `typescript/consistent-type-assertions`
    (`never`); the plugin SDK's three erasures stay, each naming it and
    `anti-slop/require-safety-comment-for-type-assertion` in one directive whose reason carries
    the proof. `no-await-in-loop` holds with no exception: steps that must run in order (a
    transaction's statements, a cursor's pages, a poll, test cases against shared state) run
    through `runInOrder` or a recursive function, and a loop that lives as long as a connection
    reads through `for await` over `pollWhile`, which keeps no chain of finished reads.
  - Lint is type-aware (`options.typeAware`, run by the `oxlint-tsgolint` devDependency): without
    it the presets' `no-floating-promises`, `no-misused-promises`, `strict-boolean-expressions`,
    `no-deprecated`, `switch-exhaustiveness-check` and `no-unsafe-*` are skipped without a word.
    An `any` a library hands back (a postgres.js row, a stream chunk, `JSON.parse`, a caught
    `ORPCError`) is parsed with zod or narrowed by a guard (`jsonRows`, `isORPCError`) where it
    enters.
  - `switch-exhaustiveness-check` takes a `default` as exhaustive
    (`considerDefaultExhaustiveForUnions`): a default is how a switch says every other case means
    nothing to it, and one that must name every case ends in `const exhaustive: never = x`.
  - `sort-imports` is on for the names inside braces only (`ignoreDeclarationSort`): oxfmt's
    `sortImports` orders the declarations but not their specifiers.
  - `unicorn/filename-case` is off in `apps/web/agent/tools/**`: eve names a tool after its file
    and replaces a built-in only through its own slot (`read_file.ts`), and a directive can't reach
    a rule about a path.
  - `plugins/**` and `packages/field-types/**`, both written on the plugin API, may not import
    the app, a plugin, core's field types or Next (`boundaries.test.ts` holds what lint can't:
    exports, dependencies, versions).
  - `no-fixed-sleep` and `no-flake-masking` allow exact counts in five test files: one proving
    that nothing arrives within a window (the frame bridge), two proving a real Postgres times out
    (`pg-proxy`, the driver patch), and two hang guards (the frame-bridge contract, the MCP
    server), which in `node:test` lower a timeout from none rather than raise it.
  - landmines' `no-test-doubles` matches only Vitest and Jest callees, so `node:test`'s
    `t.mock.method` is kept to what [testing.md](testing.md) allows by review, not lint.
- **Packages export named entrypoints and folder namespaces, never `./*` to `src`**: a new
  top-level module of `contract`, `service` or `db` adds its line to `exports`, so what a package
  offers is a choice, not every file it happens to hold.
