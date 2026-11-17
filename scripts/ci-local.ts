/**
 * `pnpm ci:local`: CI's three jobs (`.github/workflows/ci.yml`, which this follows step for step),
 * run on this machine as CI runs them: in a fresh worktree of HEAD with no .env, against throwaway
 * databases on the local Postgres (`pnpm db:start`), one job after another on one port.
 *
 *   pnpm ci:local [--only=ci,runtime,runtime-dev] [--keep]
 *
 * `--keep` leaves the worktree and the databases. Each job's output goes to its log in the
 * artifacts folder it prints; a failed step prints its last lines.
 */
import type { ChildProcess } from "node:child_process";
import { execFileSync, spawn, spawnSync } from "node:child_process";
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
const port = process.env.CI_LOCAL_PORT ?? "3100";
const origin = `http://localhost:${port}`;
const run = `ci_${Date.now().toString(36)}`;
const workdir = fs.mkdtempSync(path.join(os.tmpdir(), "dataembed-ci-"));
const worktree = path.join(workdir, "repo");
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
const admin = postgres(server, { max: 1, onnotice: () => null });
const created: string[] = [];

const databaseUrl = (name: string, query = "") => {
  const url = new URL(server);
  url.pathname = `/${name}`;
  url.search = query;
  return url.toString();
};

/** A job's own database and its sample server's, as each CI job gets a Postgres of its own. */
const databasesFor = async (job: Job) => {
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

const logOf = (job: Job) => path.join(artifacts, `${job}.log`);

class StepFailedError extends Error {
  override name = "StepFailedError";
}

const step = (job: Job, title: string, args: string[], env: Record<string, string>) => {
  console.log(`  ▸ ${title}`);
  const log = logOf(job);
  const from = fs.existsSync(log) ? fs.statSync(log).size : 0;
  fs.appendFileSync(log, `\n=== ${title}\n`);
  const fd = fs.openSync(log, "a");
  const result = spawnSync("pnpm", args, {
    cwd: worktree,
    env: { ...process.env, ...env },
    stdio: ["ignore", fd, fd],
  });
  fs.closeSync(fd);
  if (result.status !== 0) {
    const output = fs.readFileSync(log, "utf-8").slice(from).split("\n");
    console.log(output.slice(-60).join("\n"));
    throw new StepFailedError(`${title} failed (exit ${String(result.status ?? result.signal)})`);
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

const listening = async () => {
  try {
    await fetch(origin, { signal: AbortSignal.timeout(2000) });
    return true;
  } catch {
    return false;
  }
};

const waitFor = async (job: Job, url: string) => {
  console.log(`  ▸ ${url} answers`);
  for (let attempt = 0; attempt < 180; attempt += 1) {
    if (await answers(url)) {
      return;
    }
    await sleep(1000);
  }
  throw new StepFailedError(`${url} never answered (see ${logOf(job)})`);
};

let serving: ChildProcess | null = null;

const serve = (job: Job, args: string[], env: Record<string, string>) => {
  console.log(`  ▸ pnpm ${args.join(" ")}`);
  const fd = fs.openSync(logOf(job), "a");
  serving = spawn("pnpm", args, {
    cwd: worktree,
    detached: true,
    env: { ...process.env, ...env },
    stdio: ["ignore", fd, fd],
  });
  fs.closeSync(fd);
};

/** Only the server this run started: its process group, never another `next` on the machine. */
const stopServing = async () => {
  const pid = serving?.pid;
  serving = null;
  if (pid === undefined) {
    return;
  }
  process.kill(-pid, "SIGTERM");
  for (let attempt = 0; attempt < 30 && (await listening()); attempt += 1) {
    await sleep(1000);
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // Already gone.
  }
};

const BASE_ENV = {
  // Build/test placeholder (32+ characters), as ci.yml sets it: better-auth refuses its default.
  BETTER_AUTH_SECRET: "ci-placeholder-secret-not-used-for-anything-0000",
  CI: "true",
  NEXT_TELEMETRY_DISABLED: "1",
  TURBO_TELEMETRY_DISABLED: "1",
};

const ciJob = async () => {
  const { database, samples } = await databasesFor("ci");
  const env = {
    ...BASE_ENV,
    POSTGRES_URL: "postgresql://placeholder@127.0.0.1:5432/placeholder",
    SAMPLE_DATABASE_URL: samples,
    TEST_POSTGRES_URL: database,
  };
  step("ci", "Typecheck", ["typecheck"], env);
  step("ci", "Lint", ["lint"], env);
  step("ci", "Format", ["format"], env);
  step("ci", "Knip", ["knip"], env);
  step("ci", "Push schema", ["db:push"], { ...env, POSTGRES_URL: database });
  step("ci", "Push schema again (must change nothing)", ["-F", "db", "push:check"], {
    ...env,
    POSTGRES_URL: database,
  });
  step("ci", "Test", ["test"], env);
  step("ci", "Build", ["build"], env);
};

const runtimeEnv = async (job: Job) => {
  const { database, samples } = await databasesFor(job);
  return {
    ...BASE_ENV,
    DATA_SOURCE_ALLOW_PRIVATE_HOSTS: "true",
    PORT: port,
    POSTGRES_URL: database,
    RUNTIME_ARTIFACTS: path.join(artifacts, job),
    RUNTIME_ORIGIN: origin,
    SAMPLE_DATABASE_URL: samples,
  };
};

const runtimeJob = async () => {
  const env = {
    ...(await runtimeEnv("runtime")),
    AGENT_MOCK_MODEL: "true",
    OPERATOR_EMAILS: "runtime-operator@dataembed.local",
  };
  step("runtime", "Push schema", ["db:push"], env);
  step("runtime", "Build", ["build"], env);
  step("runtime", "Build the agent", ["-F", "@repo/web", "build:agent"], env);
  serve("runtime", ["-F", "@repo/web", "start"], env);
  await waitFor("runtime", `${origin}/auth/login`);
  await waitFor("runtime", `${origin}/eve/v1/health`);
  step("runtime", "Runtime checks", ["-F", "@repo/web", "runtime:checks"], env);
};

const runtimeDevJob = async () => {
  const env = { ...(await runtimeEnv("runtime-dev")), MCP_E2E_ORIGIN: origin };
  step("runtime-dev", "Push schema", ["db:push"], env);
  serve("runtime-dev", ["-F", "@repo/web", "dev"], env);
  await waitFor("runtime-dev", `${origin}/auth/login`);
  await waitFor("runtime-dev", `${origin}/eve/v1/health`);
  step("runtime-dev", "Every agent tool (MCP e2e)", ["-F", "@repo/web", "mcp:e2e"], env);
  await stopServing();
  const inviteOnly = {
    ...env,
    AGENT_MOCK_MODEL: "true",
    OPERATOR_EMAILS: "runtime-operator@dataembed.local",
  };
  serve("runtime-dev", ["-F", "@repo/web", "dev"], inviteOnly);
  await waitFor("runtime-dev", `${origin}/auth/login`);
  step(
    "runtime-dev",
    "Data sources, AI, the waitlist and the pages once",
    ["-F", "@repo/web", "runtime:checks", "--only=12,11,31,13"],
    inviteOnly,
  );
};

const JOB_RUNS: Record<Job, () => Promise<void>> = {
  ci: ciJob,
  runtime: runtimeJob,
  "runtime-dev": runtimeDevJob,
};

const cleanUp = async () => {
  await stopServing();
  if (!keep) {
    for (const database of created) {
      await admin.unsafe(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
    }
    execFileSync("git", ["worktree", "remove", "--force", worktree], { cwd: ROOT_DIR });
  }
  await admin.end();
};

const main = async () => {
  if (await listening()) {
    throw new Error(`Something already answers at ${origin}: set CI_LOCAL_PORT to a free port.`);
  }
  fs.mkdirSync(artifacts, { recursive: true });
  execFileSync("git", ["worktree", "add", "--detach", worktree, "HEAD"], { cwd: ROOT_DIR });
  const head = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
    cwd: ROOT_DIR,
    encoding: "utf-8",
  }).trim();
  console.log(`CI on ${head}, in ${worktree}; logs in ${artifacts}`);
  const failed: string[] = [];
  try {
    step(jobs[0] ?? "ci", "Install", ["install", "--frozen-lockfile"], BASE_ENV);
    if (jobs.some((job) => job !== "ci")) {
      step(
        jobs.at(-1) ?? "ci",
        "Install Chromium",
        ["-F", "@repo/web", "exec", "playwright", "install", "chromium"],
        BASE_ENV,
      );
    }
    for (const job of jobs) {
      console.log(`\n${job}`);
      try {
        await JOB_RUNS[job]();
        console.log(`  ✓ ${job}`);
      } catch (error) {
        if (!(error instanceof StepFailedError)) {
          throw error;
        }
        failed.push(`${job}: ${error.message}`);
        console.log(`  ✗ ${error.message}`);
      } finally {
        await stopServing();
      }
    }
  } finally {
    await cleanUp();
  }
  if (failed.length > 0) {
    console.log(
      `\nFailed (logs in ${artifacts}):\n${failed.map((line) => `  ${line}`).join("\n")}`,
    );
    process.exitCode = 1;
  } else {
    console.log(`\nCI passed on ${head}: ${jobs.join(", ")}.`);
  }
};

await main();
