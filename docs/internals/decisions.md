# Decisions

Each is a choice a change could quietly undo, then why it stands. Changing one is a decision for
the owner: say so before you do. How each works is in [overview.md](./overview.md); the words are
the [glossary](./glossary.md)'s.

## Direction (owner, 19 Dec 2026 to 1 Jan 2027)

- **Malleable software on your own data**, as an editor is on your own code. Each person gets a UI
  that helps them work, and shapes it with the agent. The first users are ops and support teams
  working records all day, so records come first; dashboards stay part of what a person's UI can
  be.
- **We make the pieces, people make the app.** Being able to make software doesn't tell anyone what
  to make, so the pieces, defaults and templates carry our design; how they're combined is each
  person's, and needs to suit nobody else. So a need is met with a piece others can combine,
  not a feature for one team.
- **The data is the common ground.** People's apps may differ in everything but the rows, so what
  they must agree on lives in the customer's columns, never only in our config. How separate
  workspaces, on schemas of their own, would understand each other is open: a direction, with
  nothing built or promised.
- **A demo is SQL plus one template**, and installing a template on a demo or on your own tables
  is one path: map its slots, then install. Demo-specific skills and instructions ship inside their template.
- **Demo data is real.** Every demo holds published records we may reuse, credited on its page, with their real dates,
  from the primary source, never made-up ones. No private individuals' details. A column of ours
  (Startup funding's Review) says so. Tests may use made-up fixtures.
- **Templates read only through slot-bound records and aggregates**, never raw SQL: SQL names
  tables, so it can't move to someone else's.
- **Installing a template is a copy.** A template is serialized plugin JSON; there is no fork
  button, no link back and no update from where it came from, so no read-only built-in status.
- **One workspace document.** Everyone's config (object and field settings, views, page
  arrangements, the theme, workspace plugins) is one JSON shape, by slug, that
  `workspaces.export` writes and `workspaces.install` applies; a template is one written over
  slots. Storage stays as today's rows and path-keyed layers, so the document is a view of them,
  not a second copy. The document and each plugin name their `format`, upgraded as they're read
  (`plugin/workspace-plugin-format.ts`), so a copy outlives a change of format.
- **Theme is one key of that document**; a template may set it and Just me may override it. One
  frame, `sidebar`: the `tabs` frame and the Today template go.
- **Power concepts are changed by asking the agent** (profiles, skills, instructions), as herdr's
  agent edits its config; Settings lists them with Reset and Remove. Allowances and MCP servers
  keep their forms: an agent can't widen its own access, so those tools are excluded.
- **The chat bar is the base of the app** (1 Jan 2027): one bar at the bottom center of every page,
  always there, and what's behind it changes with what the person wants. It replaces the copilot's
  side panel. A message sent from it opens a peek: only that question, the latest steps and the
  answer, as tall as they are.
- **Data and view are picked apart** (1 Jan 2027): connect a database or a demo, then pick a view on
  top of it, and change either later without the other. A view that doesn't fit the data isn't
  shown, with no note on what it needs. The rail, sidebars and tabs stay, as one of the views: an
  SQL editor. Which of the two shows, the page alone or the editor around it, is the shell layout's
  `frame`: a layer like any other, so the server draws the right one and an agent can set it.
- **Cloud first.** Multiplayer, background agents, automations and approvals need a server. A
  database only a tailnet reaches is a local source behind a bridge, best on an always-on machine
  in that network; statements aren't routed through each viewer's own computer.

## Data

- **Postgres only.** Reads, writes, introspection, the SQL console and the demo speak one dialect;
  a second engine would double each.
- **Query and write, never DDL.** The schema is the team's, changed with their own tools, and a
  sync picks it up; only the demo is built by us. No role is checked on connect (owner's call), so
  an extension that opens its own connection (`dblink`) stays open unless the role lacks DDL rights.
- **Customer SQL only reads.** `sql.query` and `sql.explain` run one statement in a `READ ONLY`
  transaction that always rolls back; Postgres, not our parser, is the boundary (it refuses a
  write inside a function too). Rows change only through the record service.
- **A filter may hold a person's own SQL, in reads only**: parsed alone, run in the read's
  `READ ONLY` transaction, `;`, `$1`, `?` and unbalanced parentheses refused. One saved for
  Everyone runs for every member and on its view link: equal power, since any member may run any
  read in the console.
- **Every table is browsable on connect**: hiding only declutters; access control is the source
  role's.
- **Values live only in source columns**, never in our database or on a Mac, so nothing syncs,
  drifts or needs wiping. A local source's statements and rows pass through `bridge_frames`, each
  deleted by the read that takes it.
- **Data-source access is `read_only` < `read_write` (default)**; raising it is the irreversible
  `updateConnection`. Neither reaches the schema.
- **Verified TLS in production**: credentials and rows cross the internet. A local source may turn
  it off, since its hop is the bridge's computer's own network.
- **The demo is a schema and a role per workspace in our own database**, `read_write`, built with
  the app's own login, kept after a workspace connects its own, never rebuilt. No second server or
  env var to run; the role reaches only its schema, and its TLS is `POSTGRES_URL`'s.

## Local sources and bridges

- **Only execution moves to a bridge.** The server compiles every statement (identifiers ours,
  values bound); the bridge runs it and answers rows, never builds SQL. Tool calls, metadata,
  layers, activity, undo and approvals stay in the cloud, where what they decide lives.
- **A bridge runs statements, not bytes**: a tunnel is one transaction (`begin`, batches, commit or
  close), so a read is one round trip. Our database is the relay because a Vercel function can't
  hold a connection to a desktop. An older bridge gets a 426, never a hang.
- **A bridge is a computer, and pairing it is the consent**: it serves any database its computer
  reaches, refusing link-local, multicast and reserved addresses. An owner or admin confirms the
  pairing code; agents' asks wait for an approval.
- **A local source's password stays on its computer** (`safeStorage` in the Mac app, a 0600 file
  for the CLI, else `.pgpass`); what a person types crosses our server once, in a frame deleted on
  read.
- **The Mac app is a shell on the deployed web app**, in Electron as kyh/init's is, with no screens
  of its own and signed in like a browser tab. Its only credential of its own is its bridge's.
- **The Mac app's relay runs in a utility process**, over JSON-RPC as kyh/idlebiz's server does:
  no second binary to sign.
- **A Mac release happens only when the owner asks** (`pnpm release`), built, signed and notarized
  on the owner's machine: a published version can't be taken back, only followed.

## Activity and undo

- **Activity is best effort, after COMMIT**: our database can't join the source's transaction,
  and a committed write must never report failure.
- **Undo writes `before` back, guarded by `after`**, and never undoes record creates or deletes,
  an import's inserts or SQL runs, whose inverse would destroy or invent data. A seed's records
  are the exception: undo deletes them, refused whole once any was changed since.
- **Activity covers data and the config members shape**, not admin settings (plugin enablement
  and settings, a source's name and schemas) or an object's key: those cascade or are set once.
- **Activity values are cleared after 90 days**: customer data belongs in its own database.

## Config and layers

- **Layers: defaults < Everyone < Just me**, for everything people shape. A click writes Just me;
  Save for everyone and view create, rename, reorder and delete are admin's.
- **No revisions or compare-and-set on layers**: the last write to a path wins, undo goes through
  activity, and Just-me clicks save best effort.
- **Workspace plugins are data**: a spec of our catalog or a sandboxed frame, never server code;
  bundled plugins are compiled in.
- **Others' changes reach an open page by polling** every ten seconds: serverless functions hold
  no socket, and one small read is enough.

## Access and agents

- **Scopes are read < write < admin**, for keys, apps and agent sessions alike, capped by the role
  (viewers read, members write, owners and admins admin). `forOneself` work (a person's own Just
  me, saved queries, apps, leaving) passes their own session whatever the role.
- **Undo first, approve what can't be undone.** An `irreversible` call from anything but a
  person's session waits for an admin; an allowance lets one requester run one tool for good, still
  logged. Over MCP, an approval is a URL-mode elicitation, never form-mode, which a client could
  answer for its own agent.
- **Parity by construction**: `callers: "agents"` makes a procedure an MCP and copilot tool from
  one catalog, so no hand-written tool drifts from the contract.
- **List the everyday tools, find the rest**: about a dozen listed (~5k tokens), every other tool
  by search. Per-key tool sets would cost a column, a consent screen and a choice nobody makes well.
- **One agent on eve, every model through the AI Gateway**: no provider's platform holds our
  sessions or tools. A one-shot editor assist calls the gateway directly, refused and metered as a
  session would be.
- **The host sets every session's budget** (thread $5, fill ≤$50, find_records $10, automation run
  $2), and `ai_spend` records it. So a job starts only from a person or their automation, and an
  agent's create, change or resume of one waits for an approval.
- **An automation runs one run at a time and never wakes from its own runs**: no chain can loop or
  fan out. It reaches only the MCP servers it names.
- **A workspace MCP server's credentials never pass through a model**: admins add them, agents
  only list them.
- **`agent_sessions.user_id` has no foreign key**: a deleted account's sessions keep their person,
  whose eve token the cron needs to end them.
- **A public view link is the one way records leave without an account**: publishing is
  irreversible, the page reads fresh as its publisher with the read scope, and shows values and
  labels only.
- **Invite-only**: unset `OPERATOR_EMAILS` fails closed on Vercel and open locally.

## Code and contract

- **Product words everywhere**, field and workspace included, spelled by [naming.md](./naming.md);
  a library's noun is mapped where we configure it. A second word for one thing is a translation
  every reader and agent pays for.
- **Naming departs from tamery's rules where they'd cost more**: plural namespaces, `delete` (not
  `remove`, which is for membership), `xOf` derivations, uuid v4 ids (Postgres 15 has no
  `uuidv7()`), batch writes so a bulk edit is one call, a namespace's router beside its code.
- **The workspace slug is in the input**, never a header: one resolution path for every caller.
- **Outputs are zod schemas**: oRPC strips undeclared keys, so a secret can't leak through a spread.
- **Invalidation is declared on the contract**: the mutation cache and the copilot apply the same
  `invalidates`.
- **Tenancy by composite foreign keys** `(workspace_id, id)`, and no workspace id from input. The
  single-column `set null` links are written only from resolved rows.
- **Production's schema takes only additions without the owner**: drizzle-kit pushes without a
  transaction, so drops, renames and changed columns wait for the owner's
  `pnpm db:push-remote --unguarded`, which refuses without a terminal.
- **Hosted on Vercel only**; the Mac app's releases are GitHub releases of the public
  kyh/dataembed.
- **Small by choice**: a hand-rolled spec renderer, charts as a view type, client export capped at
  50,000 rows.
- **Packages export named entrypoints**, never `./*` to `src`: what a package offers is a choice.
- **Lint is ultracite's presets plus landmines, and outtrue's strict preset for the interface,
  every rule an error, type-aware**, so an agent's
  shortcut fails the gate rather than review. The config's exceptions, each for a reason a
  directive can't carry:
  - No ultracite or landmines rule is off everywhere. The plugin SDK's three type erasures each carry their proof in one
    directive. Steps that must run in order use `runInOrder`, a recursive function, or `for await`
    over `pollWhile`; never `await` in a loop.
  - `switch-exhaustiveness-check` takes a `default` as exhaustive; one that must name every case
    ends in `const exhaustive: never = x`.
  - `sort-imports` sorts only names inside braces; oxfmt orders the declarations.
  - `node/no-process-env` is off in files named `env.ts`, one per runtime: each reads its variables
    there and turns a blank into unset, so `??` fallbacks work.
  - `unicorn/filename-case` is off in `apps/web/agent/tools/**`: eve names a tool after its file.
  - `plugins/**` and `packages/field-types/**` may not import the app, a plugin, core's field
    types or Next; `boundaries.test.ts` holds what lint can't.
  - `no-fixed-sleep` and `no-flake-masking` allow exact counts in five test files that prove
    something does not arrive, or that real Postgres times out.
  - outtrue covers `apps/` and `packages/`, with `logical-properties` (no right-to-left language)
    and `index-in-sync` (no component index) off and `text-contrast` at WCAG AA. In `packages/ui`,
    where primitives build on each other, `layout-only-classname` and `no-reach-in-selectors` are
    off too.
  - landmines' `no-test-doubles` sees only Vitest and Jest, so `node:test`'s `t.mock.method` is
    kept to [testing.md](./testing.md)'s rules by review.
