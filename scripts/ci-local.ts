/**
 * `pnpm ci:local`: CI's three jobs (`.github/workflows/ci.yml`, which this follows step for step),
 * run on this machine as CI runs them: at once, each in its own worktree of HEAD with no .env, on
 * its own throwaway databases on the local Postgres (`pnpm db:start`) and its own port, counting up
 * from `CI_LOCAL_PORT` (default 3100). Cargo builds into a target dir per job that outlives the
 * worktrees, under apps/desktop's own, as CI's Rust cache keeps compiled crates between runs.
 *
 *   pnpm ci:local [--only=ci,runtime,runtime-dev] [--keep]
 *
 * `--keep` leaves the worktrees and the databases. Each job's output goes to its log in the
 * artifacts folder it prints; a failed step prints its last lines.
 */
import type { ChildProcess } from "node:child_process";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseEnv } from "node:util";

import postgres from "postgres";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");
const JOBS = ["ci", "runtime", "runtime-dev"] as const;
type Job = (typeof JOBS)[number];

const only = process.argv.find((arg) => arg.startsWith("--only="))?.slice("--only=".length);
const jobs = JOBS.filter((job) => only === undefined || only.split(",").includes(job));
const keep = process.argv.includes("--keep");
const basePort = Number(process.env.CI_LOCAL_PORT ?? "3100");
const run = `ci_${Date.now().toString(36)}`;
const workdir = fs.mkdtempSync(path.join(os.tmpdir(), "dataembed-ci-"));
const artifacts = path.join(workdir, "artifacts");

const serverUrl = () => {
  if (process.env.CI_LOCAL_POSTGRES_URL) {
    return process.env.CI_LOCAL_POSTGRES_URL;
  }
  const local = path.join(ROOT_DIR, ".env.local");
  const url = fs.existsSync(local) ? parseEnv(fs.readFileSync(local, "utf-8")).POSTGRES_URL : null;
  if (!url) {
    throw new Error("No local Postgres: run `pnpm db:start`, or set CI_LOCAL_POSTGRES_URL.");
  }
  return url;
};

const server = serverUrl();
// One connection: CREATE DATABASE copies template1, and refuses while another session is on it.
const admin = postgres(server, { max: 1, onnotice: () => null });
const created: string[] = [];
const worktrees: string[] = [];

/** What GitHub gives each job: a checkout, a Postgres and a machine (here, a port) of its own. */
interface Runner {
  cargoTarget: string;
  job: Job;
  log: string;
  origin: string;
  port: string;
  server: ChildProcess | null;
  worktree: string;
}

const runnerFor = (job: Job): Runner => {
  const port = String(basePort + JOBS.indexOf(job));
  return {
    // One per job: cargo locks a target dir for the length of a build.
    cargoTarget: path.join(ROOT_DIR, "apps/desktop/src-tauri/target/ci-local", job),
    job,
    log: path.join(artifacts, `${job}.log`),
    origin: `http://localhost:${port}`,
    port,
    server: null,
    worktree: path.join(workdir, job),
  };
};

const databaseUrl = (name: string, query = "") => {
  const url = new URL(server);
  url.pathname = `/${name}`;
  url.search = query;
  return url.toString();
};

const databasesFor = async ({ job }: Runner) => {
  const name = `${run}_${job.replaceAll("-", "_")}`;
  for (const database of [name, `${name}_samples`]) {
    await admin.unsafe(`CREATE DATABASE "${database}"`);
    created.push(database);
  }
  // The local sample server has no TLS, which the app's client otherwise asks for.
  return {
    database: databaseUrl(name),
    samples: databaseUrl(`${name}_samples`, "?sslmode=disable"),
  };
};

/** Every process a step or a server runs, each leading a group of its own so its whole tree stops. */
const running = new Set<ChildProcess>();
const interrupted = new AbortController();

const signalGroup = (child: ChildProcess, signal: NodeJS.Signals) => {
  if (child.pid === undefined) {
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch {
    // Already gone.
  }
};

// Its children lead groups of their own, which a Ctrl-C at the terminal doesn't reach.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    interrupted.abort();
    for (const child of running) {
      signalGroup(child, "SIGTERM");
    }
  });
}

const spawnIn = (runner: Runner, args: string[], env: Record<string, string>) => {
  const fd = fs.openSync(runner.log, "a");
  const child = spawn("pnpm", args, {
    cwd: runner.worktree,
    detached: true,
    // turbo.json passes CARGO_TARGET_DIR through to apps/desktop's tasks.
    env: { ...process.env, ...env, CARGO_TARGET_DIR: runner.cargoTarget },
    stdio: ["ignore", fd, fd],
  });
  fs.closeSync(fd);
  running.add(child);
  child.once("close", () => running.delete(child));
  return child;
};

const step = async (runner: Runner, title: string, args: string[], env: Record<string, string>) => {
  if (interrupted.signal.aborted) {
    throw new Error(`${title}: interrupted`);
  }
  console.log(`  ${runner.job} ▸ ${title}`);
  const from = fs.existsSync(runner.log) ? fs.statSync(runner.log).size : 0;
  fs.appendFileSync(runner.log, `\n=== ${title}\n`);
  const child = spawnIn(runner, args, env);
  await once(child, "close");
  const exit = child.exitCode ?? child.signalCode;
  if (exit !== 0) {
    const output = fs.readFileSync(runner.log).subarray(from).toString("utf-8").split("\n");
    console.log([`--- ${runner.job}: ${title}`, ...output.slice(-60)].join("\n"));
    throw new Error(`${title} failed (exit ${String(exit)})`);
  }
};

/** Answers as `curl --fail` counts it: any status under 400. */
const answers = async (url: string) => {
  try {
    const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(5000) });
    return response.status < 400;
  } catch {
    return false;
  }
};

const listening = async (origin: string) => {
  try {
    await fetch(origin, { signal: AbortSignal.timeout(2000) });
    return true;
  } catch {
    return false;
  }
};

const waitFor = async (runner: Runner, urlPath: string) => {
  const url = `${runner.origin}${urlPath}`;
  console.log(`  ${runner.job} ▸ ${url} answers`);
  for (let attempt = 0; attempt < 180 && !interrupted.signal.aborted; attempt += 1) {
    if (await answers(url)) {
      return;
    }
    await sleep(1000);
  }
  throw new Error(`${url} never answered (see ${runner.log})`);
};

const serve = (runner: Runner, args: string[], env: Record<string, string>) => {
  console.log(`  ${runner.job} ▸ pnpm ${args.join(" ")}`);
  runner.server = spawnIn(runner, args, env);
};

/** Only the server this job started: its process group, never another `next` on the machine. */
const stopServing = async (runner: Runner) => {
  const { server: serving } = runner;
  runner.server = null;
  if (serving === null) {
    return;
  }
  signalGroup(serving, "SIGTERM");
  for (let attempt = 0; attempt < 30 && (await listening(runner.origin)); attempt += 1) {
    await sleep(1000);
  }
  signalGroup(serving, "SIGKILL");
};

const BASE_ENV = {
  // Build/test placeholder (32+ characters), as ci.yml sets it: better-auth refuses its default.
  BETTER_AUTH_SECRET: "ci-placeholder-secret-not-used-for-anything-0000",
  CI: "true",
  NEXT_TELEMETRY_DISABLED: "1",
  TURBO_TELEMETRY_DISABLED: "1",
};

const ciJob = async (runner: Runner) => {
  const { database, samples } = await databasesFor(runner);
  const env = {
    ...BASE_ENV,
    POSTGRES_URL: "postgresql://placeholder@127.0.0.1:5432/placeholder",
    SAMPLE_DATABASE_URL: samples,
    TEST_POSTGRES_URL: database,
  };
  // Of CI's other desktop steps, WebKitGTK is Linux's (macOS ships its own webview), and the
  // runner's target dir stands in for the Rust cache.
  await step(
    runner,
    "Desktop Rust toolchain",
    ["-F", "@repo/desktop", "exec", "rustup", "toolchain", "install"],
    env,
  );
  await step(runner, "Typecheck", ["typecheck"], env);
  await step(runner, "Lint", ["lint"], env);
  await step(runner, "Format", ["format"], env);
  await step(runner, "Knip", ["knip"], env);
  await step(runner, "Push schema", ["db:push"], { ...env, POSTGRES_URL: database });
  await step(runner, "Push schema again (must change nothing)", ["-F", "db", "push:check"], {
    ...env,
    POSTGRES_URL: database,
  });
  await step(runner, "Test", ["test"], env);
  await step(runner, "Build", ["build"], env);
};

const runtimeEnv = async (runner: Runner) => {
  const { database, samples } = await databasesFor(runner);
  return {
    ...BASE_ENV,
    DATA_SOURCE_ALLOW_PRIVATE_HOSTS: "true",
    PORT: runner.port,
    POSTGRES_URL: database,
    RUNTIME_ARTIFACTS: path.join(artifacts, runner.job),
    RUNTIME_ORIGIN: runner.origin,
    SAMPLE_DATABASE_URL: samples,
  };
};

const installChromium = (runner: Runner) =>
  step(
    runner,
    "Install Chromium",
    ["-F", "@repo/web", "exec", "playwright", "install", "chromium"],
    BASE_ENV,
  );

const runtimeJob = async (runner: Runner) => {
  const env = {
    ...(await runtimeEnv(runner)),
    AGENT_MOCK_MODEL: "true",
    OPERATOR_EMAILS: "runtime-operator@dataembed.local",
  };
  await installChromium(runner);
  await step(runner, "Push schema", ["db:push"], env);
  await step(runner, "Build", ["build", "--filter=@repo/web"], env);
  await step(runner, "Build the agent", ["-F", "@repo/web", "build:agent"], env);
  serve(runner, ["-F", "@repo/web", "start"], env);
  await waitFor(runner, "/auth/login");
  await waitFor(runner, "/eve/v1/health");
  await step(runner, "Runtime checks", ["-F", "@repo/web", "runtime:checks"], env);
};

const runtimeDevJob = async (runner: Runner) => {
  const env = { ...(await runtimeEnv(runner)), MCP_E2E_ORIGIN: runner.origin };
  await installChromium(runner);
  await step(runner, "Push schema", ["db:push"], env);
  serve(runner, ["-F", "@repo/web", "dev"], env);
  await waitFor(runner, "/auth/login");
  await waitFor(runner, "/eve/v1/health");
  await step(runner, "Every agent tool (MCP e2e)", ["-F", "@repo/web", "mcp:e2e"], env);
  await stopServing(runner);
  const inviteOnly = {
    ...env,
    AGENT_MOCK_MODEL: "true",
    OPERATOR_EMAILS: "runtime-operator@dataembed.local",
  };
  serve(runner, ["-F", "@repo/web", "dev"], inviteOnly);
  await waitFor(runner, "/auth/login");
  await step(
    runner,
    "Data sources, AI, the waitlist and the pages once",
    ["-F", "@repo/web", "runtime:checks", "--only=12,11,31,13"],
    inviteOnly,
  );
};

const JOB_RUNS: Record<Job, (runner: Runner) => Promise<void>> = {
  ci: ciJob,
  runtime: runtimeJob,
  "runtime-dev": runtimeDevJob,
};

const minutes = new Intl.NumberFormat("en", {
  maximumFractionDigits: 1,
  style: "unit",
  unit: "minute",
  unitDisplay: "narrow",
});

const runJob = async (runner: Runner) => {
  const started = performance.now();
  const took = () => minutes.format((performance.now() - started) / 60_000);
  try {
    await step(runner, "Install", ["install", "--frozen-lockfile"], BASE_ENV);
    await JOB_RUNS[runner.job](runner);
    return `✓ ${runner.job} (${took()})`;
  } catch (error) {
    return `✗ ${runner.job} (${took()}): ${error instanceof Error ? error.message : String(error)}`;
  } finally {
    await stopServing(runner);
  }
};

const cleanUp = async (runners: Runner[]) => {
  await Promise.all(runners.map(stopServing));
  if (!keep) {
    for (const database of created) {
      await admin.unsafe(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
    }
    for (const worktree of worktrees) {
      execFileSync("git", ["worktree", "remove", "--force", worktree], { cwd: ROOT_DIR });
    }
  }
  await admin.end();
};

const main = async () => {
  const runners = jobs.map(runnerFor);
  for (const { origin } of runners) {
    if (await listening(origin)) {
      throw new Error(`Something already answers at ${origin}: set CI_LOCAL_PORT to a free port.`);
    }
  }
  fs.mkdirSync(artifacts, { recursive: true });
  const head = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
    cwd: ROOT_DIR,
    encoding: "utf-8",
  }).trim();
  console.log(`CI on ${head}: ${jobs.join(", ")} at once; logs in ${artifacts}`);
  let results: string[] = [];
  try {
    for (const { worktree } of runners) {
      execFileSync("git", ["worktree", "add", "--detach", worktree, head], { cwd: ROOT_DIR });
      worktrees.push(worktree);
    }
    results = await Promise.all(runners.map(runJob));
  } finally {
    await cleanUp(runners);
  }
  console.log(`\n${results.join("\n")}`);
  if (results.some((result) => result.startsWith("✗"))) {
    console.log(`\nLogs in ${artifacts}`);
    process.exitCode = 1;
  } else {
    console.log(`\nCI passed on ${head}.`);
  }
};

await main();
