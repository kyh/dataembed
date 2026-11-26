import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";

import { runInOrder } from "@repo/contract/run-in-order";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { users } from "@repo/db/drizzle-schema-auth";
import { chromium } from "playwright";

import { e2eFetch } from "./mcp-e2e/client-address";
import type { Person } from "./mcp-e2e/people";
import { api, firstWorkspace, giveSample, join, signIn, signUp } from "./mcp-e2e/people";
import { CHECKS } from "./runtime-checks/checks";
import type { Run } from "./runtime-checks/harness";
import { open, problemLine, settled } from "./runtime-checks/harness";

const origin = process.env.RUNTIME_ORIGIN ?? "http://localhost:3000";
const artifacts = process.env.RUNTIME_ARTIFACTS;

const onlyFlag = process.argv.find((argument) => argument.startsWith("--only="));
const requested = onlyFlag?.slice("--only=".length).split(",") ?? null;
const unknown = requested?.filter((id) => !CHECKS.some((check) => String(check.id) === id)) ?? [];

if (unknown.length > 0) {
  throw new Error(`--only names no check: ${unknown.join(", ")}.`);
}

const only = requested ? new Set(requested.map(Number)) : null;

const modeOf = async (run: Run) => {
  const { close, page } = await open(run, run.owner, "/auth/login");
  const development = await page.evaluate(() => document.querySelector("nextjs-portal") !== null);
  await close();

  return (development ? "development" : "production") satisfies Run["mode"];
};

const keepFailure = async (run: Run, id: number) => {
  if (artifacts === undefined) {
    return;
  }

  await mkdir(artifacts, { recursive: true });

  await Promise.all(
    run.sessions.map(async ({ page }, index) => {
      if (!page.isClosed()) {
        await page.screenshot({ path: `${artifacts}/check-${id}-${index}.png` });
        await writeFile(`${artifacts}/check-${id}-${index}.yml`, await page.ariaSnapshot());
      }
    }),
  );
};

const login = await e2eFetch(`${origin}/auth/login`);

if (login.status !== 200) {
  throw new Error(`No server answers at ${origin} (RUNTIME_ORIGIN).`);
}

const operatorOf = async () => {
  const [email] = process.env.OPERATOR_EMAILS?.split(",") ?? [];

  if (email === undefined || email.trim() === "") {
    return null;
  }

  const address = email.trim();
  const [known] = await db.select({ id: users.id }).from(users).where(eq(users.email, address));
  const operator = await (known ? signIn : signUp)(origin, address, "Otto Operator");
  await db.update(users).set({ emailVerified: true }).where(eq(users.email, address));

  return operator;
};

const newPerson = async (operator: Person | null, email: string, name: string) => {
  if (operator) {
    await api(operator).waitlist.approve({ email });
  }

  return await signUp(origin, email, name);
};

const stamp = Date.now().toString(36);
const browser = await chromium.launch();
const operator = await operatorOf();
const owner = await newPerson(operator, `runtime-${stamp}-owner@dataembed.local`, "Olive Owner");
const member = await newPerson(operator, `runtime-${stamp}-member@dataembed.local`, "Mia Member");
const shared = await firstWorkspace(owner);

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

await runInOrder(CHECKS, async (check) => {
  if (only === null || only.has(check.id)) {
    run.check = String(check.id);
    const started = Date.now();
    const known = run.problems.length;

    try {
      await check.run(run);
      const stillOpen = run.sessions.filter(({ page }) => !page.isClosed());
      await Promise.all(
        stillOpen.map(async ({ page }) => {
          await settled(page);
        }),
      );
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

    await Promise.all(
      run.sessions.map(async ({ close }) => {
        await close();
      }),
    );
    run.sessions.length = 0;
  }
});

await Promise.all(
  run.atEnd.map(async (undo) => {
    await undo();
  }),
);

await browser.close();

await db.$client.end();

if (failed > 0) {
  console.log(`${failed} failed.`);
  process.exitCode = 1;
} else {
  console.log("All passed.");
}
