# Testing

How to check a change, from the static gate to the running app, and the rules for writing tests.
[AGENTS.md](../../AGENTS.md) (Verifying) has the short version.

## The gate and the suites

Static gate (CI runs it too):

```sh
pnpm verify           # typecheck · lint · format · knip · test
```

- **Tests** are `node:test` on plain `node --test` for every `*.test.ts`, which imports only
  `.ts` modules. They test substantial logic and nothing else: there are no component, DOM,
  browser or end-to-end tests.
- **Database suites** run against `TEST_POSTGRES_URL`: a second database, `test`, on the branch's
  local Postgres. `pnpm db:start` writes its URL into `.env.database`, `pnpm db:push` creates it
  when missing and pushes the schema to it, and the `test` scripts of `packages/service`,
  `apps/web` and `apps/bridge` load that file, so after `pnpm bootstrap` a plain `pnpm test` runs
  them. Without the variable they skip; with `CI` set the helper throws instead
  (`packages/service/src/testing/db-suite.ts`), and it throws when the app's own connection
  (`POSTGRES_URL`) names another database than the test one. Suites don't truncate: each makes a
  workspace and schemas of its own and removes them, so a run leaves the database as it found it
  and the dev database is never written. `TEST_DATASOURCE_URL` optionally points the data-source
  suites at a separate "customer" database. Never module-mock; never skip a test to get past a
  failure.
- **Counting.** `pnpm test` stops at the first failing package: use
  `pnpm exec turbo run test --continue`.
- **Route types.** `apps/web`'s typecheck runs `next typegen` first. A bare `tsc` there caches
  `PageProps` errors in `apps/web/.cache/tsbuildinfo.json` that outlive typegen: delete the file.
- **The Mac app.** `apps/desktop` is TypeScript like the rest: `tsc`, `node:test` over its main
  process, and `pnpm build` bundles it with electron-vite, nothing signed or packed. Electron's own
  binary isn't needed for any of them.
- **CI** (`.github/workflows/ci.yml`) adds a frozen-lockfile install, a schema push that a second
  must leave unchanged (`pnpm -F db push:check`), `pnpm build`, which type-checks
  `apps/web/scripts/**`, and the smoke (below). `pnpm ci:local` runs its two jobs here, step for step
  (`scripts/ci-local.ts`, kept in step with the workflow) and at once, as CI does: each in a fresh
  worktree of HEAD with no `.env`, on throwaway databases on the local Postgres and a port of its
  own, counting up from `CI_LOCAL_PORT` (default 3100).

Runtime: `pnpm prove <flow>` drives the running app and writes `.evidence/<flow>/`: `before.png`,
`after.png`, `a11y.txt` and `result.json`, with the words it saw and any console errors. A flow's
`surface` is the web app in Chromium or the Mac app's shell, which prove builds and opens through
Playwright's Electron driver (`scripts/prove/surfaces.ts`). Don't stop at typecheck: run the flow
and look at it. The shell's own logic (which navigations stay in the window, links, notices, the
password vault, the bridge's states) is unit-tested beside it under node; what only macOS shows (the
menu, notices, the keychain) stays for a person, with `pnpm dev:desktop`.

```sh
pnpm dev:web &
pnpm prove --list    # each flow, its route and the files behind it
pnpm prove sign-in   # or several names, or --all
```

`PROVE_URL` names another local server, `PROVE_CHROMIUM` a Chromium when playwright-core has not
installed its own. As root, as in a cloud session, prove runs Electron as `nobody` through
`setpriv`, since Chromium refuses its sandbox as root; the sandbox stays on. The first run on a
cold `next dev` waits for each route to compile.

**The smoke.** `apps/web/scripts/smoke.ts` is what every push runs past the gate, in CI's `smoke`
job on `next start`, in seconds: the app and the agent answer, a new person connects the Sales demo
and reads its records, the workspace page renders signed in, an API key lists the tools and
reads records over MCP, and `/mcp` passes MCPJam's protocol, MCP Apps and Tasks suites on both
protocol eras (`smoke/mcp-conformance.ts`, `@mcpjam/cli` fetched by `pnpm dlx`, not a dependency).
It needs no browser. Against a running server:

```sh
RUNTIME_ORIGIN=http://localhost:3000 pnpm -F @repo/web smoke
```

It reads the server's `POSTGRES_URL` and signs each person in by a code it mints in that database,
so no inbox is read. On `next dev` with `AGENT_MOCK_MODEL=true`, AI runs on eve's mock model: it echoes each message,
runs `$ <command>` in the sandbox and `fan out <n>` across n copies, and a job finishes on its
first answer.

**What a real model covers.** Nothing in CI calls a model. Tests use the fake platform
(`packages/service/src/testing/fake-agent-platform.ts`); the service suites and the smoke hold the
app's side (which tools a caller gets, what waits for approval, what a write stores), never which
tool a model picks or what it writes. After a change to the agent, its tools or its sessions, the
owner runs `pnpm agent:smoke` (below). An agent session never does: it spends real tokens.

## Writing tests

- Test behaviour that can break: access and scope guards, the record path against a real
  database, undo, drift, external formats (TSV, CSV, SQLSTATEs), races, and the logic a bug fix
  changed. Leave out what types already guarantee, copy text, callback wiring and props rendered to
  static markup.
- Extend before you add: when an existing test or table covers the behaviour, add a row or an
  assertion there.
- Test logic, not components. Logic a component calls lives in a `.ts` beside it and gets a node
  test there; a dependency bound to components (the app registry, the RPC link) comes in as a
  parameter. Rendering, focus and Base UI's behaviour get no test: Base UI is trusted, and a look
  in the browser covers what a person sees.
- A logic, data, state or protocol bug gets a failing test first, then the fix. A purely visual one
  gets before and after screenshots and no test.
- Never module-mock; the fakes are real implementations of a seam
  (`packages/service/src/testing/fake-agent-platform.ts`). Never skip a test to get past a failure.
- No test fakes HTTP to the app server: code that calls it takes its calls as a dependency
  (`procedureUtilsOver`), so a test passes a function that answers as the server would. An
  outside vendor reached only through an SDK that takes no `fetch` (Resend, GitHub through
  better-auth, eve's client) is stood in for with `t.mock.method(globalThis, "fetch", ...)` on the
  test's context, which Node restores when the test ends (`packages/service/src/testing/github.ts`).
  Silencing `console` and one injected failure (`Server.prototype.connect` in the MCP server's
  test) are the only other replacements. Lint doesn't hold this: landmines' `no-test-doubles`
  matches only Vitest and Jest callees, so review does.
- A test that waits, waits on the thing: `until(...)` on a state, `t.mock.timers` for a clock.
  Never a bare sleep or a raised timeout: landmines' `no-fixed-sleep` and `no-flake-masking` hold
  it. The few files that still wait a fixed time (proving nothing arrives, or a real backend's
  timing) are counted in `oxlint.config.ts`'s allow lists; lower a count as soon as one goes.
- A test sits beside what it tests and is named `<subject>.test.ts`; test data is
  `<name>.fixture.ts`. The service's helpers live in `src/testing/`.
- A test's setup is a side-effect import, its first: `import "../testing/test-env.ts"` in the service
  (the service's `env` is parsed once, on import, so its variables must be set and `RESEND_API_KEY`
  removed before anything loads `env.ts`). The formatter sorts every other import and
  keeps side-effect ones on top, so a setup imported for its names can land after what it sets up.
