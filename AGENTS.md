# dataembed

dataembed is malleable software on a team's own Postgres: we make a small set of well-designed
pieces, and each person composes them, mostly by asking, into the app that suits their work. It is
built in three layers: a database client (every table browsable and editable, live), one agent that
can do anything a person can (the copilot, or an outside agent over MCP), and a view layer people
reshape (views, page layouts and plugins, for themselves or for everyone). One Next.js app on one
typed backend (oRPC, better-auth, Drizzle, Postgres, the agent on eve), and a Mac app that is only
a window on it.

This file is the guide for whoever changes the code. It is meant to be run, not only read.

## The idea, and what it asks of a change

People shouldn't have to work the way a software maker imagined, nor design and maintain an app
from a blank page. So we design the pieces (views, sections, the spec catalog, actions,
automations, themes), people compose them, and everyone's version stays in step because it sits on
the same rows. [README.md](README.md#the-idea) has it in full. When you design a change:

- **Build a piece, not one team's feature.** Ask what the copilot could combine it into that
  nobody asked for. Improving a piece that exists beats adding one: it reaches what people have
  already built.
- **Have an opinion.** People often can't name what they want until they see it, so pieces,
  defaults and templates arrive designed. A blank canvas or a wall of options isn't flexibility.
- **Let one person's app be odd.** A shape that suits only them is the point: it lives in Just me
  and needs nobody's agreement.
- **Keep shared meaning in the data.** Apps that look nothing alike agree only through the rows. A
  fact about the business (a status, an owner) belongs in a column, never in a plugin's config,
  where other people's apps and agents can't see it.
- **Workspaces understanding each other is a direction, not a feature.** Don't build toward it, or
  describe it as built, unless the owner asks.

## How we work

The same text in every kyh repo: change it in `kyh/init` first, then copy it out. A stricter rule
elsewhere in this repo wins.

- **Test what you changed, once, as you go.** Run the full `pnpm verify` once, before you push, not
  before each commit. Re-run a passing check only when a later change could affect it. Don't
  benchmark or compare old and new unless asked.
- **Go deeper where a mistake is costly**: a schema change or migration, auth, payments, a release,
  or a bug that is hard to reproduce. Check those as much as they need.
- **Do what was asked.** List other problems you notice at the end, and leave them alone.
- **When a request is unclear, pick a sensible default, say which, and keep going.** Ask first only
  when a wrong guess would be hard to undo.
- **Visual work gets a fresh reviewer.** Before you call it done, have a subagent that hasn't seen
  the work critique screenshots of it. Fix what it finds, in two rounds at most.

## What we don't compromise on

1. **The customer's Postgres is the one truth.** Values live only in source columns. Our database
   holds config, credentials and an activity log, never a copy of a row.
2. **Parity by construction.** Anything a person can do, an agent can: a procedure declares who may
   call it, and that alone makes it a copilot tool, an MCP tool, an OpenAPI operation and a
   command.
3. **Undo first, approve what can't be undone.** A reversible write runs at once and offers Undo.
   An irreversible one from anything but a person's own session waits for an admin.
4. **Layers, not forks.** Defaults, then Everyone, then Just me, for views, layouts and workspace
   plugins alike. A click writes Just me.
5. **Small on purpose.** Understand the real constraint, then build the smallest model that makes
   the right behaviour unsurprising. Don't preserve complexity because it exists; don't add
   machinery because it looks like architecture.

[docs/internals/decisions.md](docs/internals/decisions.md) lists every decision a change could
quietly undo, with its reason. Changing one is the owner's call: say so before you do.

## Words

Prose, TSDoc, UI copy, code, the database and tool names use the product's words
([glossary](docs/internals/glossary.md)): a **data source** is a connected Postgres; an **object**
is a table as we show it, a **field** a column, a **record** a row; an **agent** acts over MCP,
the **copilot** is the panel in the **chat bar**, a **thread** one conversation, a **job** AI work that runs on its
own, an **approval** a held irreversible call. A library's noun stays in its wiring: better-auth's
organization is our workspace. A file that imports the `Field` type imports
`@repo/ui/components/field`'s `Field` primitive as `FormField`.

Names follow [naming.md](docs/internals/naming.md). The rules most often hit:

- Tables plural snake_case, exported as their camelCase; columns derived, never typed;
  `<target>_id`, `<participle>_at`, bare booleans; state in one status column.
- Namespaces are plural nouns (`records`, `members.setRole`); verbs `list` `get` `create`
  `update` `delete`, `remove` for members, `revoke` for credentials; a write that takes several
  takes a batch keyed by the plural noun; MCP and OpenAPI names derive from router keys.
- Types `<Noun>`, `<Noun>Summary`, `<Noun>Detail`; schemas `<verb><Noun>Input`; `xOf` derives,
  a verb acts, `toX` builds a DTO; constants carry their unit (`_MS`, `_DAYS`).
- A folder per namespace (`api-key/api-key-contract.ts`), no product-named bins; a component is
  named for what it renders, in a file of that name.

## Run it

```sh
pnpm install && pnpm bootstrap --yes   # .env, a local Postgres (no Docker), the schema, the dev user
pnpm dev:web                           # → localhost:3000/auth/login (not /sign-in), as dev@dataembed.local with the code it prints
pnpm dev:desktop                       # the Mac app's window on the local web app, started too
```

Node 26. In a cloud sandbox read
[Fresh clone and cloud sessions](docs/operations/development.md#fresh-clone-and-cloud-sessions)
first: Postgres won't run as root, and turbo can fail with `Exec format error`; both have a one-line
fix there. The same page has headless sign-in, every command and every env rule.

## Cloud sessions

The same text in every kyh repo: change it in `kyh/init` first, then copy it out.

Start cloud sessions, on this repo alone or in a project thread, on the "kyh" cloud environment; any
other sets nothing up. Its setup script installs dependencies, writes `.env` from each `.env.example`
with fresh secrets, adds the user Postgres runs as (sessions are root) and links the Vercel Blob
stores without a real key. It starts no process: carry on from the quickstart. Whatever else a cloud
session needs goes there, not in a `SessionStart` hook, which project threads never run.

An app with a Vercel Blob store names it in its `.env.example`: `BLOB_STORE_ID` and, commented out,
`VERCEL_PROJECT_ID`, `VERCEL_ORG_ID` and `VERCEL_GIT_REPO_SLUG` (this repo's name). They are ids, not
secrets. The setup script links every app that has all four, so a new store needs those lines and no
change to the environment. Cloud sessions then read and write the live store. The script skips ids
that name another repo, so a new repo made from `kyh/init` never writes to init's store: replace all
four values, or delete the lines. Never add them where this guide's own rules forbid it.

## Surface parity

The same text in every kyh repo with more than one way in, up to the list of surfaces: change it in
`kyh/init` first, then copy it out.

- **A capability ships on every surface in the same change.** A surface is a way in to the product:
  an app, a command, a tool, an API, a published package. Adding, renaming or removing something, go
  through the list below and say in the PR what changed on each.
- **Define it once, in the contract**: input, output, permission, errors. A command and a tool for
  the same thing share its name and field names.
- **The words move too**: docs, skills, tool descriptions, `--help`, `/llms.txt`.
- **A gap needs its reason, in the surface's parity test.** The test fails on a capability the
  surface lacks, or has alone, without one. Fix a gap your change caused; report any other.

The surfaces here:

- **Agents and scripts**: `callers: "agents"` in a procedure's `access` meta makes it a copilot tool,
  an MCP tool, an `/api/v1` operation and a `dataembed` command (`apps/cli`), with no work per
  surface: `agent-surface.test.ts`, `openapi-spec.test.ts` and `command.test.ts` hold them to it.
  `callers: "people"` keeps it to the web app and must carry its `reason`.
- **The web app**, built by hand: `apps/web/src/surface-parity.test.ts` fails on a procedure no page
  calls, on what a page does past the contract (better-auth's client, a service module), and on a
  tool only the copilot has.
- **The Mac app** shows the web app; `apps/desktop/src/surface-parity.test.ts` has the reason for
  each command its shell adds. `apps/bridge` only relays a database.

What else a change has to reach is in [Hit every surface](#hit-every-surface).

## Hit every surface

The usual defect is a change that works where you tried it and is missing elsewhere. Before
calling work done, walk this list and say which entries applied.

- **Callers.** A procedure is called by the web app, the copilot (in process), outside agents
  (MCP) and scripts (`/api/v1`, the `dataembed` command). Its `access` meta decides which; a new capability a person has is
  usually one an agent should have.
- **Credentials.** A session, an API key, a connected app (OAuth) and an agent session each
  resolve to a role and a scope (read < write < admin). Check the least one that should pass and
  the most one that should not.
- **Layers.** Defaults, Everyone, Just me. A config change says which layer it writes, shows which
  layer a value comes from, and resets.
- **Ways in.** What the object page does, the record page, the record sheet, the board, the command
  menu and a spec or frame panel often do too.
- **Reverse states.** A way in needs a way out and a way to see it: Undo for a reversible write,
  an approval for one that isn't, show for hide. A one-way door is a bug.
- **Drift.** The customer's tables change under us: a missing table or column, a keyless table, a
  read-only source.
- **What a write changes.** Its `invalidates` (the reads it may change), its activity entry, its
  undo.
- **States of a read.** Loading, empty, refused, failed (`readStateOf`, `ReadFallback`), and
  narrow screens.
- **What agents are told.** Tool descriptions, the instructions, `workspaces.describe`. They are
  budgeted in tokens (`agent-surface.test.ts`). `server.json` is `/mcp`'s MCP Registry entry
  (`com.dataembed/dataembed`, DNS-verified). Republish with `mcp-publisher publish` only when that
  metadata changes, bumping `version` first (the registry refuses a republished one). A 401 means
  logging in again with the DNS key, kept outside the repo at
  `~/.config/dataembed/mcp-registry-ed25519.pem` on the maintainer's machine:
  `mcp-publisher login dns --domain dataembed.com --private-key "$(openssl pkey -in <pem> -outform DER | tail -c 32 | xxd -p -c 64)"`.
- **The Mac app.** It shows the deployed web app, so a web change reaches it with the deploy, while
  the shell (`apps/desktop`) changes only with a release and installed copies lag. What may load in
  any of its windows, frames included, is `apps/desktop/src/main/navigation.ts`: our origin and
  `https://dataembed.com`, which redirects to it. Anything else is refused in place, and reaches the browser (or Mail) only as a
  new-window request, so an off-site link opens in a new tab. The web app reaches the shell only through
  `apps/web/src/lib/desktop-bridge.ts`, its ten commands, events and shapes in
  `@repo/contract/bridge/desktop-shell(-schema)`, which the shell imports too.
- **Docs.** User docs in `apps/web/content/docs` (bump `modified`), and whatever here or in
  `docs/` the change makes untrue.

## Verifying

- **The gate** is `pnpm verify`: typecheck, lint, format, knip, test. CI runs it with a schema
  push that a second push must leave unchanged, `pnpm build` and a smoke of `next start`
  (`pnpm smoke`).
- **While you iterate**, run what you touched: `cd <package> && pnpm test`, or one file with
  `POSTGRES_URL=<url> node --test <file>`: the database client throws on import
  without one, and a placeholder (`postgresql://placeholder@127.0.0.1:5432/placeholder`, as the
  test scripts use) is enough. Database suites run on `TEST_POSTGRES_URL`, the `test` database
  `pnpm db:start` writes into `.env.database` and `pnpm db:push` pushes the schema to: after
  `pnpm bootstrap --yes` a plain `pnpm test` runs them, without it they skip, and in CI they fail
  instead. For one database file, set both variables to that URL.
- **`pnpm build` catches what `verify` doesn't** (request data outside `<Suspense>`): build after
  changing a page or a layout.
- **Then test it end to end.** With `pnpm dev:web` running on the seeded database, `pnpm e2e <flow>` drives a
  feature in Chromium, or in the Mac app's shell, and writes `.evidence/<flow>/`: `before.png`,
  `after.png`, `a11y.txt`, `result.json`. `--list` maps each flow to its files. Look at `after.png`
  and cite it in the PR; no flow covers the change? Add one to `scripts/e2e/flows.ts`. It runs
  locally, not in CI. Setup and variables are in
  [testing.md](docs/internals/testing.md#the-gate-and-the-suites). A change to a procedure agents
  call is checked over MCP with a key, as the smoke's last step does.
- **Before a push to main**, commit and run `pnpm ci:local`: CI's two jobs on this machine, at
  once, each in a worktree of HEAD on throwaway databases. A push to main deploys; `pnpm deploy:check` waits for it and asks production whether
  it answers.
- **A schema change reaches production before its code does**: code that reads a new column fails
  until the column exists. `pnpm db:push-remote --dry-run` lists what production lacks, and
  `pnpm db:push-remote` pushes it when every statement only adds. A drop, a rename, a changed column
  or a NOT NULL column with no default it refuses: those are the owner's `--unguarded`.
- **Never call a real model.** Tests use the fake platform; `next dev` with
  `AGENT_MOCK_MODEL=true` runs eve's mock. `pnpm agent:smoke` is the owner's.
- **Never** `pnpm db:push-remote --unguarded` (nothing undoes its drops), never run
  `pnpm release` beyond `--check` unless the owner asks for that release (it updates every
  installed Mac app: releases are built and signed on the owner's machine, never in CI), and never skip or weaken a
  test to get to green.

[docs/internals/testing.md](docs/internals/testing.md) has the suites in full and the rules for
writing tests.

## Commits and pull requests

- A commit is `Area: what changed` in one plain line
  (`Activity: undo refuses a deleted plugin's changes`), with a body only when the why isn't
  obvious.
- One request, one pull request, unless asked to split. The description follows
  `.github/pull_request_template.md`: the problem, the change, the surfaces, how it was verified.
  UI changes carry before and after screenshots, uploaded, never committed.

## Documentation

Most changes need no internal doc change: agents read the code.

- `docs/internals/` holds decisions and their reasons, constraints that span modules, and traps
  the source doesn't show. Before adding a paragraph, ask what someone would get wrong without it.
  If reading the code answers it, leave it out. Don't enumerate fields, narrate control flow or keep
  file catalogs.
- The code carries no prose comments (`landmines/no-comments`). A reason the code can't show
  goes in the commit or PR; a suppression's reason is its directive's `-- reason`; a dangerous,
  recurring footgun gets one single-line `// WARNING: …`. TSDoc stays only on exported API.
- When a documented rule changes, rewrite or delete its text; don't append the new account under
  the old.
- `docs/operations/` is how to run and operate; `apps/web/content/docs` is for users, in the
  product's voice.
- Don't commit plans, notes or scratch files.

## How it works

A request names its workspace by slug in its input. `createORPCContext` resolves the credential
once into a principal; `requireWorkspace` resolves the workspace, enforces the procedure's declared
access, and holds an irreversible call from anything but a session as an approval. Records are
read and written only through the record service, which compiles SQL from our metadata (every
identifier ours, every value a bound parameter; a SQL condition a person wrote only in a read),
runs one transaction on the customer's database and logs activity after it commits. Config
(views, layouts, workspace plugins) is layers resolved by pure code the server, the browser and
agents share. The browser reads with TanStack Query and writes with mutations; the mutation cache
applies each write's declared `invalidates`. Every AI job is a session of one eve agent, which
reaches dataembed only through the same tools MCP serves.

The map and its constraints: [docs/internals/overview.md](docs/internals/overview.md). Read the
page for the area before you change it:

| Changing                                                  | Read                                                  |
| --------------------------------------------------------- | ----------------------------------------------------- |
| a procedure, its access, an output, a mutation, a form    | [contract.md](docs/internals/contract.md)             |
| records, table sync, drift, activity, undo, counts        | [drift-and-undo.md](docs/internals/drift-and-undo.md) |
| the agent, threads, jobs, approvals, the relay            | [copilot.md](docs/internals/copilot.md)               |
| data sources, plugins, layers, auth (anything structural) | [overview.md](docs/internals/overview.md)             |
| a name: a table, a procedure, a type, a file              | [naming.md](docs/internals/naming.md)                 |
| the Mac app, its bridge, a release                        | [overview.md](docs/internals/overview.md#the-mac-app) |

## Where code lives

```
apps/web/src/app/        routes: (marketing) · (auth) · (start) · (operator) · (app)/[workspace] · (docs) · api
apps/web/agent/          the eve agent: model, instructions, channel, hooks, tools, sandbox
apps/web/src/components/ what more than one route uses; a route's own pieces sit in its _components
apps/web/src/plugin-host/ the registry, the in-app views, plugin actions, workspace plugins (ui-spec, frame)
apps/web/scripts/        smoke · agent-smoke
scripts/                 what you run by hand: bootstrap, seed, sign-in code, release, ci:local
scripts/e2e/             pnpm e2e: the flows, and the surfaces they run on
apps/desktop/            the Mac app: an Electron shell (windows, navigation, menu, updater; the bridge's relay in a utility process)
apps/cli/                the `dataembed` command: a command per agent operation, over /api/v1
apps/bridge/             the command-line bridge (`pnpm bridge`): relays a database only its computer reaches
packages/contract/       the oRPC contract: schemas, access meta, the agent catalog, layers, layouts
packages/service/        implements it: a folder per contract domain, its router beside its code; postgres/ the customer database
packages/db/             Drizzle schema and client, local Supabase config
packages/plugin-sdk/     the plugin API (manifest · server · app · contributions)
packages/bundled-plugins/ the composition root for first-party plugins
packages/ui/             shadcn base-vega primitives, the form kit, charts, AI components
packages/datagrid/       the vendored tablecn data grid (TanStack Table v9)
packages/lint/           the repo's own oxlint rules
packages/field-types/    core's field types: a library the host reads, not a plugin
plugins/*                the first-party plugins, one package each (pnpm plugins:sync updates the bundle)
.agents/skills/          practices-* skills: the upstream practice behind each convention, with its link
```

Dependencies run one way: `contract`, then `db`, `ui`, `datagrid`, `plugin-sdk`, `field-types`,
`plugins/*`, `bundled-plugins`, `service`, and `web` on top. Only server code imports
`@repo/service`, and only `@repo/service` imports `@repo/db`: lint holds both walls
(`no-restricted-imports` in `oxlint.config.ts`), and keeps Node built-ins out of `@repo/contract`,
which ships to the browser.

## Conventions

- **Follow the upstream guide, and record it.** A tooling or library convention here follows the
  tool's own documented practice. The `practices-*` skills (`.agents/skills/`, one per area:
  development, tooling, drizzle, better-auth, orpc, nextjs, ui, testing) say how this repo does each thing and
  link the public page it follows; they load when you work in that area. Read the linked page
  before building, since the link is the source of truth. Adding or changing a convention means
  adding or changing its row in the same commit. No row without a link.
- **Model state so illegal states can't be represented.** A lifecycle is a discriminated union
  with one function that reads it and one writer, in the database too (a CHECK, an enum), never
  flags kept in line by hand. Derive what can be derived; store nothing twice.
- **Effects are for keeping something outside React in step**: a listener, a timer, focus, a
  connection. Compute during render, act in handlers and mutation callbacks, key a component to
  reset it, read server state with a query. Lint reports every effect
  (`dataembed/no-unexplained-effect`); one that stays says what it keeps in step, as its disable
  directive's reason.
- **Lint is a clean gate.** ultracite's core, react, next and anti-slop presets plus its
  landmines preset (`@interfere/landmines`: no comments, no written return types, no test doubles,
  sleeps, retries or raised timeouts, tests beside their subject named `.test.ts` /
  `.fixture.ts` / `.test-utils.ts`, explicit package `exports`) and outtrue's strict preset for the
  interface, run type-aware. Every rule is an
  error, and so is a disable directive that suppresses nothing. Fix the code rather than the config; a suppression
  says why (`// oxlint-disable-next-line rule -- reason`). The config's few exceptions are listed
  in [decisions.md](docs/internals/decisions.md). The repo's own rules live in `packages/lint`.
- **Types.** No `any`, no non-null `!`, no `as` casts: parse at the boundary or narrow with a
  guard (`as const` is fine); a generic component is memoized with `@repo/datagrid`'s
  `memoGeneric`, which keeps its type parameter. A cast that can't go (the plugin SDK's erasure
  of each plugin's own types into what its registry stores) is flagged by
  `typescript/consistent-type-assertions` and carries its proof as the directive's reason. A loop
  whose steps must run one after another is `runInOrder` (`@repo/contract/run-in-order`), a
  recursive function, or `for await` over `pollWhile` (`@repo/contract/poll-while`) when it runs as
  long as a connection does; never an `await` in a loop body. Inferred over annotated: never
  write a function's return type; pin a contract with `satisfies`, a typed variable or a generic
  argument (`.map<T>`, `new Map<K, V>`). Kebab-case filenames.
- **Env is read only in `env.ts` files** (`node/no-process-env`), one per runtime; a blank value
  reads as unset. The server's is `packages/service/src/env.ts`: a new key goes in the schema, `turbo.json` (`globalEnv`, or
  `globalPassThroughEnv` for one the platform sets) and `.env.example` together, or `env.test.ts`
  fails.
- **Scripts live in the root `scripts/`.** One stays in its workspace only when it is a step of that
  workspace's own command, or runs on its code and packages.
- **Node runs the TypeScript.** Every script and every `*.test.ts` runs on plain `node`
  (`node file.ts`, `node --test`): no tsx, no loader, no build step. Type stripping resolves nothing
  for you, so an import names the file: relative and `#/` imports carry `.ts`/`.tsx` (lint and
  `tsrs` enforce it everywhere) and syntax must be erasable. A package with no `exports` map needs
  its file path where Node loads a value from it: `next/server.js` in `apps/web/src/proxy.ts` and
  the route tests. A file that only imports types from it keeps the bare `next/server`: Node erases
  the import ([Node: TypeScript](https://nodejs.org/api/typescript.html)).
- **`#/` subpath imports, never tsconfig `paths`.** `apps/web`'s alias is `"#/*": "./src/*"` in
  its `package.json` `imports`; code imports `#/lib/foo.ts`, `#/components/x.tsx`. Node,
  TypeScript, Turbopack, Vite, knip and the shadcn CLI all read that one map. Code in another
  workspace goes through that package's `exports` (`@repo/ui/components/button`)
  ([Node: subpath imports](https://nodejs.org/api/packages.html#subpath-imports),
  [shadcn: package imports](https://ui.shadcn.com/docs/package-imports)).
- **JSX stays out of Node-run paths.** Node runs no `.tsx`, so logic a component needs lives in a
  `.ts` beside it and its test is a `*.test.ts` (`components/app/workspace-slug.ts` beside
  `workspace-provider.tsx`).
- **Tests are node tests of logic.** Only substantial logic gets a test, on `node --test`: no
  component, DOM, browser or end-to-end tests. Base UI is trusted, and what a person sees is
  checked in the browser. See the `practices-testing` skill.
- **No code debt.** No shims, compatibility layers, upgrade steps, backfills or dead code: delete
  what a change replaces. knip fails the gate on an export, file or dependency nothing uses.
- **Use the library.** Before writing a parser, a poller, a store, a debounce, a shortcut, a focus
  trap or a cache, check what TanStack (Query, Form, Store, Pacer, Hotkeys), Base UI and shadcn's
  registry, oRPC, better-auth (its crypto too), zod, papaparse and `Intl` already do. The theme is
  next-themes; the SQL editor is CodeMirror.
- **One record service.** Routers, plugins, agent tools and MCP read and write records only
  through `packages/service/src/record/` (`record-reads.ts`, `record-writes.ts`). Customer SQL runs only through `sql.query` and
  `sql.explain`, in a `READ ONLY` transaction. Nothing runs DDL on a data source.
- **Mutations go through oRPC or the better-auth client**, never Next Server Actions (lint), and
  never call `invalidateQueries`: a write declares what it changes on the contract. `authClient`
  throws every failure (set once, where it is made; lint bans `fetchOptions` on a call), so a
  better-auth call is a mutation; one whose success leaves the page reads `useLeaving`. Sign-in,
  sign-up and codes are the exception: `answerOf` (`apps/web/src/auth/auth-answer.ts`) turns the
  throw into the answer that drives the form's own attempt (`(auth)/_components/sign-in-attempt.ts`),
  which shows a refusal in the page.
- **The plugin boundary.** A plugin reaches the app only through `@repo/plugin-sdk`
  (`PluginContext` on the server, `useHost()` in the browser). Lint and
  `packages/bundled-plugins/src/boundaries.test.ts` hold it.
- **Auth gating is per page.** Every workspace page calls `requireMember(workspace, path)` behind
  `<Suspense>` or its own `loading.tsx` (the `@modal` slot's empty pages render nothing, so gate
  nothing); `apps/web/src/proxy.ts` is only an optimistic redirect.
- **Cache Components are on.** Request data (`headers()`, the session, `params`, `searchParams`)
  sits inside `<Suspense>`; no route segment `dynamic` or `revalidate`; what the server's
  environment decides renders through `AtRequestTime`, never into the static shell. The
  version-matched Next docs are in `apps/web/node_modules/next/dist/docs` (`practices-nextjs`).
- **Failed reads** show through `readStateOf` and `ReadFallback`; an RSC page's primary read is
  `fetchRead`.
- **Email reports, never promises.** Mail goes out only through `deliverEmail`, after the change it
  announces commits.
- **Dates and numbers.** Record values use `formatDateForDisplay` and `formatNumberCellValue`
  (`@repo/datagrid/lib/data-grid-values`); text that mustn't depend on the viewer uses
  `formatPinnedDate`. A record total shows only through `countLabel`.
- **No comments.** Names and types say what the code does; a constraint or outside quirk the code
  can't show goes in the commit message, or in `docs/internals/` when it spans modules.

If a rule here fights the task in front of you, say so and get the owner's answer before breaking
it.
