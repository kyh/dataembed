/**
 * The runtime suite: every check of the app's real UI, in Playwright's Chromium, against a running
 * server. It signs up an owner and a member (sign-up allows 5 a minute per client; two a run leave
 * room for a re-run), and each check that changes the workspace's shape makes one of its own.
 *
 * Start a server (`next dev`, or `next build` then `next start`) with
 * `DATA_SOURCE_ALLOW_PRIVATE_HOSTS=true` and a sample server (`SAMPLE_DATABASE_URL`, which this
 * run reads too), then run this:
 *
 *   RUNTIME_ORIGIN=http://localhost:3000 pnpm -F @repo/web runtime:checks
 *   RUNTIME_ORIGIN=http://localhost:3000 pnpm -F @repo/web runtime:checks --only=4,10
 *
 * `RUNTIME_ORIGIN` names the server (default http://localhost:3000). A line per check, then the
 * process exits non-zero if any failed. A check fails too if the console logged an error or a
 * hydration warning while it ran. `RUNTIME_ARTIFACTS` names a folder for what each browser of a
 * failed check showed. With the server's `OPERATOR_EMAILS` (sign-up invite-only), the run's first
 * operator lets its people in; a server in `next dev` with `AGENT_PLATFORM_FAKE=true` runs AI on
 * its in-memory agent. Set both as the server has them.
 */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";

import { chromium } from "playwright";
import { z } from "zod";

import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { user } from "@repo/db/drizzle-schema-auth";

import { e2eFetch } from "./mcp-e2e/client-address";
import type { Person } from "./mcp-e2e/people";
import { rpcOk, signIn, signUp } from "./mcp-e2e/people";
import { CHECKS } from "./runtime-checks/checks";
import type { Run } from "./runtime-checks/harness";
import { giveSample, join, open, problemLine, settled } from "./runtime-checks/harness";

const origin = process.env.RUNTIME_ORIGIN ?? "http://localhost:3000";
const artifacts = process.env.RUNTIME_ARTIFACTS;

const onlyFlag = process.argv.find((argument) => argument.startsWith("--only="));
const only = onlyFlag ? new Set(onlyFlag.slice("--only=".length).split(",").map(Number)) : null;

const membershipsOf = z.object({
  workspaces: z.array(z.object({ id: z.string(), slug: z.string() })),
});

/** `next dev` mounts its overlay's host element in every page; `next start` never does. */
const modeOf = async (run: Run): Promise<Run["mode"]> => {
  const { close, page } = await open(run, run.owner, "/auth/login");
  const development = await page.evaluate(() => document.querySelector("nextjs-portal") !== null);
  await close();
  return development ? "development" : "production";
};

/** What each browser of a failed check shows, in `RUNTIME_ARTIFACTS`. */
const keepFailure = async (run: Run, id: number) => {
  if (artifacts === undefined) {
    return;
  }
  await mkdir(artifacts, { recursive: true });
  for (const [index, { page }] of run.sessions.entries()) {
    if (!page.isClosed()) {
      await page.screenshot({ path: `${artifacts}/check-${id}-${index}.png` });
      await writeFile(`${artifacts}/check-${id}-${index}.yml`, await page.ariaSnapshot());
    }
  }
};

const login = await e2eFetch(`${origin}/auth/login`);
if (login.status !== 200) {
  throw new Error(`No server answers at ${origin} (RUNTIME_ORIGIN).`);
}

/**
 * The server's first operator: signed up the first time, then verified as only its inbox could,
 * in the database. Null while sign-up is open.
 */
const operatorOf = async (): Promise<Person | null> => {
  const [email] = process.env.OPERATOR_EMAILS?.split(",") ?? [];
  if (email === undefined || email.trim() === "") {
    return null;
  }
  const address = email.trim();
  const [known] = await db.select({ id: user.id }).from(user).where(eq(user.email, address));
  const operator = await (known ? signIn : signUp)(origin, address, "Otto Operator");
  await db.update(user).set({ emailVerified: true }).where(eq(user.email, address));
  return operator;
};

/** Signs one of the run's people up, let in first while sign-up is invite-only. */
const newPerson = async (operator: Person | null, email: string, name: string) => {
  if (operator) {
    await rpcOk(operator, "waitlist/approve", { email }, z.unknown());
  }
  return signUp(origin, email, name);
};

const stamp = Date.now().toString(36);
const browser = await chromium.launch();
const operator = await operatorOf();
const owner = await newPerson(operator, `runtime-${stamp}-owner@dataembed.local`, "Olive Owner");
const member = await newPerson(operator, `runtime-${stamp}-member@dataembed.local`, "Mia Member");
const {
  workspaces: [shared],
} = await rpcOk(owner, "workspace/list", {}, membershipsOf);
if (!shared) {
  throw new Error("Sign-up made no workspace.");
}

const run: Run = {
  atEnd: [],
  browser,
  check: "setup",
  member,
  mode: "development",
  operator,
  origin,
  owner,
  problems: [],
  sessions: [],
  shared,
  visited: new Set(),
};
run.mode = await modeOf(run);
run.sessions.length = 0;
await giveSample(owner, shared.slug);
await join(owner, member, shared.slug);
console.log(`Runtime checks against ${origin} (${run.mode}), workspace ${shared.slug}`);

let failed = 0;
for (const check of CHECKS) {
  if (only === null || only.has(check.id)) {
    run.check = String(check.id);
    const started = Date.now();
    const known = run.problems.length;
    try {
      await check.run(run);
      const stillOpen = run.sessions.filter(({ page }) => !page.isClosed());
      await Promise.all(stillOpen.map(({ page }) => settled(page)));
      const problems = run.problems.slice(known).map(problemLine);
      assert.deepEqual(problems, [], "the console stays clean");
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      console.log(`PASS ${check.id}. ${check.title} (${seconds}s)`);
    } catch (error) {
      failed += 1;
      const reason = error instanceof Error ? error.message : String(error);
      console.log(`FAIL ${check.id}. ${check.title}: ${reason.split("\n").slice(0, 6).join(" ")}`);
      await keepFailure(run, check.id);
    }
    await Promise.all(run.sessions.map(({ close }) => close()));
    run.sessions.length = 0;
  }
}

await Promise.all(run.atEnd.map((undo) => undo()));
await browser.close();
// The pool the operator lookup opened would keep the process from exiting.
await db.$client.end();
if (failed > 0) {
  console.log(`${failed} failed.`);
  process.exitCode = 1;
} else {
  console.log("All passed.");
}
