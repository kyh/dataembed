# Testing

How to check a change, from the static gate to the running app, and the rules for writing tests.
[AGENTS.md](../../AGENTS.md) (Verifying) has the short version.

## The gate and the suites

Static gate (CI runs it too):

```sh
pnpm verify           # typecheck · lint · format · knip · test
```

- **Tests** are `node:test` + tsx. Database suites run when `TEST_POSTGRES_URL` points at a
  Postgres with the schema pushed and skip otherwise; `TEST_DATASOURCE_URL` optionally points the
  data-source suites at a separate "customer" database. Never module-mock; never skip a test to get
  past a failure.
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
and reads its records, the workspace page renders signed in, and an API key lists the tools and
reads records over MCP. It needs no browser. Against a running server:

```sh
RUNTIME_ORIGIN=http://localhost:3000 pnpm -F @repo/web smoke
```

The two suites below go deeper and run by hand: `.github/workflows/runtime.yml` on
`workflow_dispatch` (`gh workflow run runtime.yml --ref <branch>`), or `pnpm ci:local
--only=runtime,runtime-dev`. Run them before shipping a change to what they cover.

**The runtime suite.** `apps/web/scripts/runtime-checks.ts` runs 30 Playwright checks: plugins and
workspace plugins, the command menu, views, layers and boards, layouts, fields, CSV import, the
record sheet, charts, the SQL console, data sources, the copilot, the waitlist, public view links,
open pages taking outside changes and mobile. A console error or hydration warning fails a check.
Start `next dev`, or `pnpm build` and `pnpm -F @repo/web build:agent` then
`pnpm -F @repo/web start`, with `DATA_SOURCE_ALLOW_PRIVATE_HOSTS=true` and `SAMPLE_DATABASE_URL`,
then:

```sh
RUNTIME_ORIGIN=http://localhost:3000 pnpm -F @repo/web runtime:checks   # --only=4,24 for a subset
```

The suite reads the server's `POSTGRES_URL`, `SAMPLE_DATABASE_URL` and `OPERATOR_EMAILS`: with
operators set, it signs up the first, verifies it in the database and lets its people in. On
`next dev` with `AGENT_MOCK_MODEL=true`, AI runs on eve's mock model: it echoes each message,
runs `$ <command>` in the sandbox and `fan out <n>` across n copies, and a job finishes on its
first answer. Production refuses data-source TLS off: `runtime.yml`'s `runtime` job runs the suite on
`next start` invite-only, its `runtime-dev` job runs the MCP e2e on `next dev`, then restarts it
invite-only on the mock model for checks 12, 32, 11, 31 and 13 (data sources, the numbers a
connected one shows, AI, the waitlist, the main workspace pages and every settings section once).
`RUNTIME_ARTIFACTS` names a folder for a failed check's screenshots and aria snapshots.

**Every agent tool.** `apps/web/scripts/mcp-e2e.ts` calls every MCP tool against a dev server the
way agents reach it: keys at each scope (the owner's and an admin's with admin, the default write,
read) and an app over OAuth that signs in three times (write as a 2025 client; read as a
2026-07-28 client, its writes refused; admin with a DPoP-bound token that mints a key). It needs
no model key. It fails when a tool goes uncalled, so a new procedure needs a step in
`scripts/mcp-e2e/mcp-leg.ts`.

```sh
DATA_SOURCE_ALLOW_PRIVATE_HOSTS=true pnpm -F web dev
MCP_E2E_ORIGIN=http://localhost:3000 pnpm -F web mcp:e2e
```

Each run signs up from a client address of its own, connects a scratch schema of the dev
database (`mcp_e2e`, dropped at the end) and deletes the workspaces it built.

**What a real model covers.** Nothing in CI calls a model. Tests use the fake platform
(`packages/service/src/testing/fake-agent-platform.ts`); the e2e and the runtime suite hold the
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
  `@repo/ui/test/client-render`) is for a component wired to its hooks; a runtime check is
  for what only a browser shows.
- A logic, data, state or protocol bug gets a failing test first, then the fix. A purely visual one
  gets before and after screenshots and no test.
- Never module-mock; the fakes are real implementations of a seam
  (`packages/service/src/testing/fake-agent-platform.ts`). Never skip a test to get past a failure.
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
