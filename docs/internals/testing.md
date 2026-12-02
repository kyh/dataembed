# Testing

How to check a change, from the static gate to the running app, and the rules for writing tests.
[AGENTS.md](../../AGENTS.md) (Verifying) has the short version.

## The gate and the suites

Static gate (CI runs it too):

```sh
pnpm verify           # typecheck · lint · format · knip · test
```

- **Tests** are `node:test` on plain `node --test` for every `*.test.ts`, which imports only
  `.ts` modules. A suite that renders or loads a component is a `*.test.tsx` on vitest
  (`vitest.config.ts` in `apps/web`, `packages/{ui,datagrid}`, `plugins/{copilot,kanban}`), run
  after `node --test` by the same `test` script, still asserting with `node:assert/strict`. A DOM
  suite imports `@repo/ui/test/browser` first; a server-render one doesn't.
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

Runtime: `apps/web` is the only runtime surface; drive it with Playwright's Chromium or
`agent-browser`. Don't stop at typecheck: open the flow and look at it. The Mac app's window can't
be driven headless. What it shows is the web app, covered here; the shell's own logic (which
navigations stay in the window, links, notices, the password vault, the bridge's states) is unit-tested beside it under node,
and `pnpm dev:desktop` opens it for a person to look at.

**The smoke.** `apps/web/scripts/smoke.ts` is what every push runs past the gate, in CI's `smoke`
job on `next start`, in seconds: the app and the agent answer, a new person connects the sample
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
- Test at one layer, the lowest one that fails without the change. Logic a component calls gets a
  unit test beside it; a component test (`*.test.tsx`, happy-dom through
  `@repo/ui/test/client-render`) is for a component wired to its hooks; a look in the browser is
  for what only a browser shows.
- A logic, data, state or protocol bug gets a failing test first, then the fix. A purely visual one
  gets before and after screenshots and no test.
- Never module-mock; the fakes are real implementations of a seam
  (`packages/service/src/testing/fake-agent-platform.ts`). Never skip a test to get past a failure.
- A component suite that calls the app server answers over the network with MSW: `server.use(
  rpc("records", "list", …))` on `apps/web/src/test/msw.ts`'s server, one handler per procedure
  the test expects, typed by the contract (its input under `json`, the answer's too; a refusal is
  `rpcRefusal`). No catch-all: a request no handler answers fails. Nothing replaces `fetch`, a global or a prototype (landmines'
  `no-test-doubles`): observe with a bare `vi.spyOn`, drive the real API (happy-dom's
  `element.animate` for an animation, its URL for `location.assign`). Logs from passing tests stay
  out of the output (`silent: "passed-only"`).
- A test that waits, waits on the thing: `until(...)` on a state, `t.mock.timers` for a clock.
  Never a bare sleep or a raised timeout: landmines' `no-fixed-sleep` and `no-flake-masking` hold
  it. The few files that still wait a fixed time (proving nothing arrives, or a real backend's
  timing) are counted in `oxlint.config.ts`'s allow lists; lower a count as soon as one goes.
- A test sits beside what it tests and is named `<subject>.test.ts(x)`; test data is
  `<name>.fixture.ts`. The DOM harness lives in `packages/ui/src/test/` (the web app keeps only its
  router, in `apps/web/src/test/`), a test directory, so importing it doesn't make a component test
  belong there; the service's in `src/testing/`. A test of one package's code mounted by another
  sits where the mounting code is and is named for that integration
  (`plugin-host/registry-reference-field.test.tsx`).
- A test's setup is a side-effect import, its first: `import "../testing/test-env"` in the service
  (the service's `env` is parsed once, on import, so its variables must be set and `RESEND_API_KEY`
  removed before anything loads `env.ts`), `import "@repo/ui/test/browser"` in a DOM test (happy-dom
  must register before react-dom loads). The formatter sorts every other import and
  keeps side-effect ones on top, so a setup imported for its names can land after what it sets up.
