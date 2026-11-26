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
const JOBS = ["ci", "smoke", "runtime", "runtime-dev"] as const;

type Job = (typeof JOBS)[number];

const PER_PUSH: readonly Job[] = ["ci", "smoke"];

const only = process.argv.find((arg) => arg.startsWith("--only="))?.slice("--only=".length);
const jobs = only === undefined ? PER_PUSH : JOBS.filter((job) => only.split(",").includes(job));
const keep = process.argv.includes("--keep");
const basePort = Number(process.env.CI_LOCAL_PORT ?? "3100");
const run = `ci_${Date.now().toString(36)}`;
const workdir = fs.mkdtempSync(path.join(os.tmpdir(), "dataembed-ci-"));
const artifacts = path.join(workdir, "artifacts");

const serverUrl = () => {
  if (process.env.CI_LOCAL_POSTGRES_URL !== undefined && process.env.CI_LOCAL_POSTGRES_URL !== "") {
    return process.env.CI_LOCAL_POSTGRES_URL;
  }

  const local = path.join(ROOT_DIR, ".env.local");
  const url = fs.existsSync(local) ? parseEnv(fs.readFileSync(local, "utf-8")).POSTGRES_URL : null;

  if (url === undefined || url === null || url === "") {
    throw new Error("No local Postgres: run `pnpm db:start`, or set CI_LOCAL_POSTGRES_URL.");
  }

  return url;
};

const server = serverUrl();
const admin = postgres(server, { max: 1, connection: { client_min_messages: "error" } });
const created: string[] = [];
const worktrees: string[] = [];

interface Runner {
  job: Job;
  log: string;
  origin: string;
  port: string;
  server: ChildProcess | null;
  worktree: string;
}

const runnerFor = (job: Job) => {
  const port = String(basePort + JOBS.indexOf(job));

  return {
    job,
    log: path.join(artifacts, `${job}.log`),
    origin: `http://localhost:${port}`,
    port,
    server: null,
    worktree: path.join(workdir, job),
  } satisfies Runner;
};

const databaseUrl = (name: string, query = "") => {
  const url = new URL(server);
  url.pathname = `/${name}`;
  url.search = query;

  return url.toString();
};

const createDatabase = async (database: string) => {
  await admin.unsafe(`CREATE DATABASE "${database}"`);
  created.push(database);
};

const databasesFor = async ({ job }: Runner) => {
  const name = `${run}_${job.replaceAll("-", "_")}`;

  await createDatabase(name);
  await createDatabase(`${name}_samples`);

  return {
    database: databaseUrl(name),
    samples: databaseUrl(`${name}_samples`, "?sslmode=disable"),
  };
};

const running = new Set<ChildProcess>();
const interrupted = new AbortController();

const signalGroup = (child: ChildProcess, signal: NodeJS.Signals) => {
  if (child.pid === undefined) {
    return false;
  }

  try {
    process.kill(-child.pid, signal);

    return true;
  } catch {
    return false;
  }
};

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
    env: { ...process.env, ...env },
    stdio: ["ignore", fd, fd],
  });

  fs.closeSync(fd);
  running.add(child);
  child.once("close", () => {
    running.delete(child);
  });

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

  const waitFrom = async (attempt: number) => {
    if (attempt >= 180 || interrupted.signal.aborted) {
      throw new Error(`${url} never answered (see ${runner.log})`);
    }

    if (await answers(url)) {
      return;
    }

    await sleep(1000);
    await waitFrom(attempt + 1);
  };

  await waitFrom(0);
};

const serve = (runner: Runner, args: string[], env: Record<string, string>) => {
  console.log(`  ${runner.job} ▸ pnpm ${args.join(" ")}`);
  runner.server = spawnIn(runner, args, env);
};

const stopServing = async (runner: Runner) => {
  const { server: serving } = runner;
  runner.server = null;

  if (serving === null) {
    return;
  }

  signalGroup(serving, "SIGTERM");

  const waitFrom = async (attempt: number) => {
    if (attempt < 30 && (await listening(runner.origin))) {
      await sleep(1000);
      await waitFrom(attempt + 1);
    }
  };

  await waitFrom(0);
  signalGroup(serving, "SIGKILL");
};

const BASE_ENV = {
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

const installChromium = async (runner: Runner) => {
  await step(
    runner,
    "Install Chromium",
    ["-F", "@repo/web", "exec", "playwright", "install", "chromium"],
    BASE_ENV,
  );
};

const smokeJob = async (runner: Runner) => {
  const env = await runtimeEnv(runner);

  await step(runner, "Push schema", ["db:push"], env);
  await step(runner, "Build", ["build", "--filter=@repo/web"], env);
  await step(runner, "Build the agent", ["-F", "@repo/web", "build:agent"], env);
  serve(runner, ["-F", "@repo/web", "start"], env);
  await waitFor(runner, "/auth/login");
  await step(runner, "Smoke", ["-F", "@repo/web", "smoke"], env);
};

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
    "Data sources, their numbers, AI, the waitlist and the pages once",
    ["-F", "@repo/web", "runtime:checks", "--only=12,32,11,31,13"],
    inviteOnly,
  );
};

const JOB_RUNS: Record<Job, (runner: Runner) => Promise<void>> = {
  ci: ciJob,
  runtime: runtimeJob,
  smoke: smokeJob,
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
    const dropFrom = async (index: number) => {
      const database = created[index];

      if (database !== undefined) {
        await admin.unsafe(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
        await dropFrom(index + 1);
      }
    };

    await dropFrom(0);

    for (const worktree of worktrees) {
      execFileSync("git", ["worktree", "remove", "--force", worktree], { cwd: ROOT_DIR });
    }
  }

  await admin.end();
};

const main = async () => {
  const runners = jobs.map(runnerFor);

  const taken = await Promise.all(
    runners.map(async ({ origin }) => ((await listening(origin)) ? origin : null)),
  );

  const busy = taken.find((origin) => origin !== null);

  if (busy !== undefined) {
    throw new Error(`Something already answers at ${busy}: set CI_LOCAL_PORT to a free port.`);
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
