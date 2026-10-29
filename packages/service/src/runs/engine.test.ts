import "../testing/test-env";
// What a Next.js server sets up first: the AsyncLocalStorage its request scopes (`after()`) need.
import "next/dist/server/node-environment-baseline";

import assert from "node:assert/strict";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { after, before, describe, test } from "node:test";

import { db } from "@repo/db/drizzle-client";
import { recordWriteIntent, run } from "@repo/db/drizzle-schema";
import { member, user } from "@repo/db/drizzle-schema-auth";
import { eq } from "@repo/db";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import type { JobStepResult } from "@repo/plugin-sdk/server";
import { definePluginServer } from "@repo/plugin-sdk/server";
import { ORPCError } from "@orpc/server";
import { AfterContext } from "next/dist/server/after/after-context";
import type { WorkStore } from "next/dist/server/app-render/work-async-storage.external";
import { workAsyncStorage } from "next/dist/server/app-render/work-async-storage.external";
import type { RequestStore } from "next/dist/server/app-render/work-unit-async-storage.external";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { z } from "zod";

import { createApiKey, revokeApiKey } from "../api-keys/api-keys";
import { ensureWorkspace } from "../crm/bootstrap";
import { REFUSE_FOR_GOOD, withAppTrigger } from "../testing/app-trigger";
import { createPluginRegistry } from "../plugins/registry";
import { setPluginEnabled } from "../plugins/runtime";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import { waitForSettledRun } from "../testing/runs";
import { until, waitFor } from "../testing/timing";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { scheduleBackground, startBackground } from "./background";
import { continueRunHandler } from "./continue-handler";
import { continuationToken } from "./continuation";
import type { EngineOptions } from "./engine";
import { driveRun, maintainWorkspace, recoverStaleRuns, startRun } from "./engine";
import { cancelRun, getRun, listRuns } from "./runs";

const LOST_ACCESS =
  "The key, app or person that started this run no longer has access to this workspace.";
/** Waits for a test-side condition (a step waiting, a callback made) of up to 10 s. */
const WAIT_MS = 10_000;

/**
 * The run engine on a real database with test-only jobs: multi-step progress, lease exclusivity,
 * retries and failure, failures a step reports, cancellation (running and queued), stale-lease
 * recovery, hand-off between invocations, persisted scopes, starters losing access and the
 * continuation route's authorization.
 */
const countInput = z.object({ delayMs: z.number().int().default(0), to: z.number().int().min(1) });
const countState = z.object({ n: z.number().int() });
/** Steps each run took, to prove no step ran twice. */
const stepsTaken = new Map<string, number>();
/** Cancellation each clean-up step saw. */
const cleanups: string[] = [];
/** Every `onAbandon` call, by the run's input tag. */
const abandoned: {
  error: string | null;
  lastStepFailed: boolean;
  outcome: string;
  tag: string;
}[] = [];
/** Attempts each `fail-thrice` run made, by tag. */
const attempts = new Map<string, number>();
/** When each `fail-thrice` attempt started, by tag. */
const attemptStarts = new Map<string, number[]>();
/** Tags of steps waiting for the test; `releases` emits a tag to let its step go on. */
const waiting = new Set<string>();
const releases = new EventTarget();
/** Tags whose first step already waited. */
const waited = new Set<string>();

/** Holds the step of the run tagged `tag` until the test releases it (`release`). */
const waitForTest = async (tag: string) => {
  waiting.add(tag);
  await once(releases, tag);
};

/** Lets the step waiting under `tag` go on, once it is waiting. */
const release = async (tag: string) => {
  await until(() => waiting.has(tag), `step ${tag} waiting`, WAIT_MS);
  waiting.delete(tag);
  releases.dispatchEvent(new Event(tag));
};

const abandonedOf = (tag: string) =>
  abandoned
    .filter((call) => call.tag === tag)
    .map(({ error, lastStepFailed, outcome }) => ({ error, lastStepFailed, outcome }));

/**
 * `abandonedOf(tag)` once the job's `onAbandon` was called for it: the engine calls it after it
 * saved the run finished (`waitForSettledRun` can return first).
 */
const abandonedOnceOf = async (tag: string) => {
  await until(() => abandonedOf(tag).length > 0, `${tag} abandoned`, WAIT_MS);
  return abandonedOf(tag);
};

/**
 * Runs `work` in a stand-in for a route handler's request scope, where `after()` holds a callback
 * until the response has closed: here, once `work` settled. Then waits for what the scope kept
 * alive (`waitUntil`).
 */
const inRequestScope = async <T>(work: () => Promise<T>): Promise<T> => {
  const response = new EventTarget();
  const keptAlive: Promise<unknown>[] = [];
  const afterContext = new AfterContext({
    onClose: (listener) => {
      response.addEventListener("close", listener, { once: true });
    },
    onTaskError: undefined,
    waitUntil: (promise) => {
      keptAlive.push(promise);
    },
  });
  // SAFETY: `after()` reads only the work store's `afterContext` (and its revalidation state,
  // absent here), and the work unit's `type` and `phase`.
  const workStore = { afterContext } as WorkStore;
  // SAFETY: as above.
  const requestStore = { phase: "action", type: "request" } as RequestStore;
  try {
    return await workAsyncStorage.run(workStore, () =>
      workUnitAsyncStorage.run(requestStore, work),
    );
  } finally {
    response.dispatchEvent(new Event("close"));
    await Promise.all(keptAlive);
  }
};

const manifest = definePluginManifest({
  category: "productivity",
  defaultEnabled: true,
  description: "Jobs for engine tests.",
  icon: "timer",
  id: "jobs-kit",
  name: "Jobs kit",
  secrets: {},
  settings: {},
});

const jobsKit = definePluginServer(manifest, (api) => {
  api.jobs.register({
    id: "count",
    input: countInput,
    state: countState,
    step: async ({ input, run: handle, state }): Promise<JobStepResult<{ n: number }>> => {
      stepsTaken.set(handle.id, (stepsTaken.get(handle.id) ?? 0) + 1);
      if (await handle.isCancelled()) {
        cleanups.push(handle.id);
        return { done: true, result: { cancelled: true }, state: state ?? { n: 0 } };
      }
      await sleep(input.delayMs);
      const n = (state?.n ?? 0) + 1;
      await handle.log("info", `step ${n}`);
      const done = n >= input.to;
      return {
        done,
        progress: { done: n, label: `${n} of ${input.to}`, total: input.to },
        result: done ? { counted: n } : undefined,
        state: { n },
      };
    },
  });
  api.jobs.register({
    id: "flaky",
    input: z.object({ permanent: z.boolean() }),
    state: z.null(),
    step: ({ input }) =>
      Promise.reject(
        input.permanent
          ? new ORPCError("BAD_REQUEST", { message: "The input can never work." })
          : new Error("The provider is down\n  at internal.ts:1"),
      ),
  });
  api.jobs.register({
    id: "give-up",
    input: z.object({}),
    state: countState,
    step: async ({ run: handle }) => {
      stepsTaken.set(handle.id, (stepsTaken.get(handle.id) ?? 0) + 1);
      await handle.log("info", "searching");
      return {
        done: false,
        failure: "Every search provider failed:\n  Exa is down.",
        progress: { done: 1, label: "1 search", total: 3 },
        state: { n: 1 },
      };
    },
  });
  api.jobs.register({
    id: "hold",
    input: z.object({ tag: z.string(), waitFirst: z.boolean() }),
    onAbandon: ({ error, input, lastStepFailed, outcome }) => {
      abandoned.push({ error, lastStepFailed, outcome, tag: input.tag });
      return Promise.resolve();
    },
    state: z.null(),
    step: async ({ input }) => {
      if (input.waitFirst && !waited.has(input.tag)) {
        waited.add(input.tag);
        await waitForTest(input.tag);
      }
      throw new Error("The provider is down");
    },
  });
  api.jobs.register({
    id: "fail-thrice",
    input: z.object({ tag: z.string() }),
    onAbandon: ({ error, input, lastStepFailed, outcome }) => {
      abandoned.push({ error, lastStepFailed, outcome, tag: input.tag });
      return Promise.resolve();
    },
    state: z.null(),
    // Always fails; its third (last) attempt waits for the test first.
    step: async ({ input }) => {
      const attempt = (attempts.get(input.tag) ?? 0) + 1;
      attempts.set(input.tag, attempt);
      attemptStarts.set(input.tag, [...(attemptStarts.get(input.tag) ?? []), Date.now()]);
      if (attempt === 3) {
        await waitForTest(input.tag);
      }
      throw new Error("The provider is down");
    },
  });
  api.jobs.register({
    id: "fail-late",
    input: z.object({ tag: z.string() }),
    state: z.null(),
    step: async ({ input }) => {
      await waitForTest(input.tag);
      return { done: true, failure: "Every search provider failed.", state: null };
    },
  });
  api.jobs.register({
    id: "create-record",
    input: z.object({ object: z.string() }),
    state: z.null(),
    step: async ({ ctx, input }) => {
      await ctx.records.create({ object: input.object, values: {} });
      return { done: true, state: null };
    },
  });
  api.jobs.register({
    id: "write-cells",
    input: z.object({ attributeId: z.string(), object: z.string(), recordId: z.string() }),
    state: z.null(),
    step: async ({ ctx, input }) => {
      await ctx.records.setCells({
        cells: [{ attributeId: input.attributeId, recordId: input.recordId, status: "queued" }],
        object: input.object,
      });
      return { done: true, state: null };
    },
  });
});

const registry = createPluginRegistry([jobsKit]);

/** POSTs to the continue route handler, optionally with a bearer. */
const postContinue = (runId: string, token?: string) =>
  continueRunHandler(
    new Request(`http://localhost/api/runs/${runId}/continue`, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
      method: "POST",
    }),
    runId,
  );

describe("run engine", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  const options: EngineOptions = { registry };

  const start = (input: Record<string, number | boolean | string>, jobId = "count") =>
    startRun(
      {
        actionId: jobId,
        input,
        jobId,
        pluginId: "jobs-kit",
        title: `Job ${jobId}`,
        workspace: fixture.workspace,
      },
      options,
    );

  /** A queued run nobody is driving (inserted directly, so no background kick). */
  const insertQueued = async (
    input: Record<string, number | boolean | string>,
    values: Partial<typeof run.$inferInsert> = {},
  ) => {
    const [row] = await db
      .insert(run)
      .values({
        actionId: "count",
        input,
        jobId: "count",
        organizationId: fixture.organizationId,
        pluginId: "jobs-kit",
        startedBy: fixture.workspace.actor,
        title: "Inserted",
        ...values,
      })
      .returning();
    assert.ok(row);
    return row;
  };

  before(async () => {
    fixture = await createTestWorkspace();
    await ensureWorkspace(fixture.organizationId);
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("a start with a key the plugin already started returns that run and starts nothing, concurrent starts included", async () => {
    const keyed = (key: string) =>
      startRun(
        {
          actionId: "count",
          input: { to: 1 },
          jobId: "count",
          key,
          pluginId: "jobs-kit",
          title: "Keyed",
          workspace: fixture.workspace,
        },
        options,
      );
    const [first, ...again] = await Promise.all([
      keyed("event-a"),
      keyed("event-a"),
      keyed("event-a"),
    ]);
    assert.ok(first);
    for (const same of again) {
      assert.equal(same.id, first.id);
    }
    const rows = await db.query.run.findMany({
      where: { key: "event-a", organizationId: fixture.organizationId },
    });
    assert.equal(rows.length, 1, "one run for the key");
    const settled = await waitForSettledRun(first.id);
    assert.equal(settled.status, "completed");
    assert.equal(stepsTaken.get(first.id), 1, "driven once");
    // Started again after it finished: still that run, nothing new.
    const late = await keyed("event-a");
    assert.equal(late.id, first.id);
    assert.equal(late.status, "completed");
    // Another key, or none, starts a run of its own.
    const other = await keyed("event-b");
    assert.notEqual(other.id, first.id);
    await waitForSettledRun(other.id);
    await assert.rejects(keyed(""), /1–200 characters/u);
  });

  test("drives a multi-step job to completion, persisting progress and its log", async () => {
    const started = await start({ to: 3 });
    assert.equal(started.status, "queued");
    assert.equal(started.title, "Job count");
    const settled = await waitForSettledRun(started.id);
    assert.equal(settled.status, "completed");
    assert.deepEqual(settled.result, { counted: 3 });
    assert.deepEqual(settled.progress, { done: 3, label: "3 of 3", total: 3 });
    assert.deepEqual(settled.state, { n: 3 });
    assert.equal(settled.leaseToken, null);
    assert.ok(settled.startedAt && settled.finishedAt);
    assert.equal(stepsTaken.get(started.id), 3);
    const { events, run: dto } = await getRun(fixture.workspace, started.id);
    assert.equal(dto.status, "completed");
    assert.deepEqual(
      events.map((event) => event.message),
      ["step 1", "step 2", "step 3"],
    );
    const rows = await db.query.runEvent.findMany({ where: { runId: started.id } });
    assert.ok(rows.every((row) => row.organizationId === fixture.organizationId));
  });

  test("get with waitSeconds answers once the run settles, or when the time is up", async () => {
    const quick = await start({ delayMs: 100, to: 3 });
    const begun = Date.now();
    const { run: settled } = await getRun(fixture.workspace, quick.id, { waitSeconds: 10 });
    assert.equal(settled.status, "completed");
    assert.ok(Date.now() - begun < 5000, "it answered when the run settled");

    const slow = await start({ delayMs: 150, to: 50 });
    const waitedFrom = Date.now();
    const { run: unsettled } = await getRun(fixture.workspace, slow.id, { waitSeconds: 1 });
    assert.ok(["queued", "running"].includes(unsettled.status), unsettled.status);
    assert.ok(Date.now() - waitedFrom >= 1000, "it waited the time given");
    await cancelRun(fixture.workspace, slow.id, options);
    const cancelled = await waitForSettledRun(slow.id);
    assert.equal(cancelled.status, "cancelled");
  });

  test("a record a job creates while its activity is delayed is noted in the run's log", async () => {
    const settled = await withAppTrigger(
      "record_event",
      fixture.organizationId,
      REFUSE_FOR_GOOD,
      async () => {
        const started = await start({ object: "people" }, "create-record");
        return await waitForSettledRun(started.id);
      },
    );
    await db
      .delete(recordWriteIntent)
      .where(eq(recordWriteIntent.organizationId, fixture.organizationId));
    assert.equal(settled.status, "completed");
    const { events } = await getRun(fixture.workspace, settled.id);
    const notes = events.filter((event) => event.message.startsWith("Saved to"));
    assert.deepEqual(
      notes.map((event) => event.level),
      ["info"],
    );
    assert.match(
      notes[0]?.message ?? "",
      /^Saved to Workspace database\. Its activity is still being recorded: it appears once this workspace is next used, a minute from now at the earliest\. Records: [\da-f-]{36}\.$/u,
    );
  });

  test("refuses unknown jobs, invalid input and unknown objects before queueing", async () => {
    await assert.rejects(start({ to: 1 }, "nope"), hasCode("NOT_FOUND"));
    // The first issue's path, then its message (`firstIssueText`).
    await assert.rejects(start({ to: 0 }), hasCode("BAD_REQUEST", /^Invalid input for .+: to: /u));
    const onObject = (objectId: string) =>
      startRun(
        {
          actionId: "count",
          input: { to: 1 },
          jobId: "count",
          objectId,
          pluginId: "jobs-kit",
          title: "On an object",
          workspace: fixture.workspace,
        },
        options,
      );
    await assert.rejects(onObject("no-such-object"), hasCode("NOT_FOUND"));
    const bySlug = await onObject("companies");
    const companies = await db.query.crmObject.findFirst({
      where: { organizationId: fixture.organizationId, slug: "companies" },
    });
    assert.equal(bySlug.objectId, companies?.id, "the run keeps the object's id");
    await waitForSettledRun(bySlug.id);
  });

  test("only one invocation holds a run's lease", async () => {
    const row = await insertQueued({ delayMs: 50, to: 4 });
    await Promise.all([
      driveRun(row.id, options),
      driveRun(row.id, options),
      driveRun(row.id, options),
    ]);
    const settled = await waitForSettledRun(row.id);
    assert.equal(settled.status, "completed");
    assert.equal(stepsTaken.get(row.id), 4, "each step ran exactly once");
  });

  test("retries a failing step, then fails the run with its message", async () => {
    const started = await start({ permanent: false }, "flaky");
    const settled = await waitForSettledRun(started.id);
    assert.equal(settled.status, "failed");
    assert.equal(settled.error, "The provider is down");
    assert.equal(settled.consecutiveFailures, 3);
    const { events } = await getRun(fixture.workspace, started.id);
    assert.equal(events.filter((event) => event.level === "error").length, 3);
  });

  test("fails at once on a permanent error", async () => {
    const started = await start({ permanent: true }, "flaky");
    const settled = await waitForSettledRun(started.id);
    assert.equal(settled.status, "failed");
    assert.equal(settled.error, "The input can never work.");
    assert.equal(settled.consecutiveFailures, 1);
  });

  test("cancels a running run at the next step, letting the job clean up", async () => {
    const started = await start({ delayMs: 150, to: 50 });
    await waitFor(async () => {
      const row = await db.query.run.findFirst({ where: { id: started.id } });
      return row && row.progress.done >= 1 ? row : null;
    });
    const { run: requested } = await cancelRun(fixture.workspace, started.id, options);
    assert.equal(requested.status, "running");
    const settled = await waitForSettledRun(started.id);
    assert.equal(settled.status, "cancelled");
    assert.deepEqual(settled.result, { cancelled: true });
    assert.ok(cleanups.includes(started.id));
    assert.ok((settled.progress.done ?? 0) < 50);
  });

  test("cancels a queued run at once and still gives its job a clean-up step", async () => {
    const row = await insertQueued({ to: 2 });
    const { run: cancelled } = await cancelRun(fixture.workspace, row.id, options);
    assert.equal(cancelled.status, "cancelled");
    assert.ok(cancelled.finishedAt);
    await until(() => cleanups.includes(row.id), "clean-up step", WAIT_MS);
    await driveRun(row.id, options);
    const after_ = await db.query.run.findFirst({ where: { id: row.id } });
    assert.equal(after_?.status, "cancelled", "a cancelled run is never claimed again");
    const again = await cancelRun(fixture.workspace, row.id, options);
    assert.equal(again.run.status, "cancelled");
  });

  test("cancelling a running run nobody drives re-kicks it at once, so it ends cancelled", async () => {
    const row = await insertQueued(
      { to: 50 },
      {
        heartbeatAt: new Date(Date.now() - 120_000),
        leaseToken: crypto.randomUUID(),
        leaseUntil: new Date(Date.now() - 60_000),
        startedAt: new Date(Date.now() - 180_000),
        status: "running",
      },
    );
    const { run: requested } = await cancelRun(fixture.workspace, row.id, options);
    assert.equal(requested.status, "running");
    const settled = await waitForSettledRun(row.id, WAIT_MS);
    assert.equal(settled.status, "cancelled");
    assert.deepEqual(settled.result, { cancelled: true });
    assert.ok(cleanups.includes(row.id));
  });

  test("resumes a run whose lease expired, from its stored state", async () => {
    const row = await insertQueued(
      { to: 3 },
      {
        heartbeatAt: new Date(Date.now() - 120_000),
        leaseToken: crypto.randomUUID(),
        leaseUntil: new Date(Date.now() - 60_000),
        progress: { done: 1, label: null, total: 3 },
        startedAt: new Date(Date.now() - 180_000),
        state: { n: 1 },
        status: "running",
      },
    );
    await recoverStaleRuns({ organizationId: fixture.organizationId }, options);
    const settled = await waitForSettledRun(row.id);
    assert.equal(settled.status, "completed");
    assert.deepEqual(settled.result, { counted: 3 });
    assert.equal(stepsTaken.get(row.id), 2, "it continued from the stored state");
  });

  test("a request's maintenance resumes a stale run at once, so a wait in it sees it settle; once per 30 s", async () => {
    // A workspace of its own: the shared one's maintenance already ticked (every step does).
    const maintained = await createTestWorkspace("Maintained");
    try {
      const stale = {
        heartbeatAt: new Date(Date.now() - 120_000),
        leaseToken: crypto.randomUUID(),
        leaseUntil: new Date(Date.now() - 60_000),
        organizationId: maintained.organizationId,
        startedAt: new Date(Date.now() - 180_000),
        startedBy: maintained.workspace.actor,
        status: "running" as const,
      };
      const row = await insertQueued({ to: 2 }, stale);
      const begun = Date.now();
      const { run: read } = await inRequestScope(() => {
        maintainWorkspace(maintained.organizationId, options);
        return getRun(maintained.workspace, row.id, { waitSeconds: 10 });
      });
      assert.equal(read.status, "completed", "the run was driven while the request waited");
      assert.ok(Date.now() - begun < 10_000, "it answered when the run settled");
      // Within 30 s the workspace isn't maintained again: a run gone stale since waits.
      const later = await insertQueued({ to: 1 }, stale);
      maintainWorkspace(maintained.organizationId, options);
      await sleep(500);
      const untouched = await db.query.run.findFirst({ where: { id: later.id } });
      assert.equal(untouched?.leaseToken, stale.leaseToken, "nothing claimed it");
      await recoverStaleRuns({ organizationId: maintained.organizationId }, options);
      const resumed = await waitForSettledRun(later.id);
      assert.equal(resumed.status, "completed");
    } finally {
      await maintained.remove();
    }
  });

  test("hands a run to a new invocation when the budget is spent", async () => {
    const handedOff: string[] = [];
    const budget: EngineOptions = {
      ...options,
      budgetMs: 300,
      handOff: (runId) => {
        handedOff.push(runId);
        return Promise.resolve();
      },
      stepTimeoutMs: 200,
    };
    const row = await insertQueued({ delayMs: 120, to: 5 });
    await driveRun(row.id, budget);
    assert.deepEqual(handedOff, [row.id]);
    const released = await db.query.run.findFirst({ where: { id: row.id } });
    assert.equal(released?.status, "running");
    assert.equal(released?.leaseUntil, null);
    assert.ok((released?.progress.done ?? 0) >= 1 && (released?.progress.done ?? 0) < 5);
    while (handedOff.length > 0) {
      handedOff.pop();
      await driveRun(row.id, budget);
    }
    const settled = await waitForSettledRun(row.id);
    assert.equal(settled.status, "completed");
    assert.equal(stepsTaken.get(row.id), 5);
  });

  test("a step that reports a failure ends the run failed, without a retry", async () => {
    const started = await start({}, "give-up");
    const settled = await waitForSettledRun(started.id);
    assert.equal(settled.status, "failed");
    assert.equal(settled.error, "Every search provider failed: Exa is down.");
    assert.equal(settled.consecutiveFailures, 0);
    assert.deepEqual(settled.state, { n: 1 });
    assert.deepEqual(settled.progress, { done: 1, label: "1 search", total: 3 });
    assert.equal(settled.result, null);
    await driveRun(started.id, options);
    assert.equal(stepsTaken.get(started.id), 1, "the step ran once");
    const { events } = await getRun(fixture.workspace, started.id);
    assert.deepEqual(
      events.map((event) => [event.level, event.message]),
      [
        ["info", "searching"],
        ["error", "Every search provider failed: Exa is down."],
      ],
    );
  });

  test("a run stops once the key or person that started it loses access", async () => {
    const { apiKey: created } = await createApiKey(fixture.workspace, {
      name: "Runner",
      scopes: ["plugins:run"],
    });
    const byKey = await insertQueued(
      { to: 2 },
      { scopes: ["plugins:run"], startedBy: { id: created.id, name: "Runner", type: "api_key" } },
    );
    await revokeApiKey(fixture.workspace, created.id);
    const byLeaver = await insertQueued(
      { to: 2 },
      { startedBy: { id: crypto.randomUUID(), name: "Gone", type: "user" } },
    );
    for (const row of [byKey, byLeaver]) {
      await driveRun(row.id, options);
      const settled = await waitForSettledRun(row.id);
      assert.equal(settled.status, "failed");
      assert.equal(settled.error, LOST_ACCESS);
      assert.equal(stepsTaken.get(row.id), undefined, "the job's step never ran");
    }
  });

  test("a run ended without a settling step lets its job clean up, once", async () => {
    const { apiKey: created } = await createApiKey(fixture.workspace, {
      name: "Revoked runner",
      scopes: ["plugins:run"],
    });
    await revokeApiKey(fixture.workspace, created.id);
    const byKey = await insertQueued(
      { tag: "revoked", waitFirst: false },
      {
        actionId: "hold",
        jobId: "hold",
        scopes: ["plugins:run"],
        startedBy: { id: created.id, name: "Revoked runner", type: "api_key" },
      },
    );
    await driveRun(byKey.id, options);
    const refused = await waitForSettledRun(byKey.id);
    assert.equal(refused.error, LOST_ACCESS);
    assert.deepEqual(await abandonedOnceOf("revoked"), [
      { error: LOST_ACCESS, lastStepFailed: false, outcome: "failed" },
    ]);

    const exhausted = await start({ tag: "exhausted", waitFirst: false }, "hold");
    const failed = await waitForSettledRun(exhausted.id);
    assert.equal(failed.status, "failed");
    assert.equal(failed.consecutiveFailures, 3);
    assert.deepEqual(await abandonedOnceOf("exhausted"), [
      { error: "The provider is down", lastStepFailed: true, outcome: "failed" },
    ]);

    // Cancelled while its step was failing: the cancel wins, and the job still cleans up.
    const cancelled = await start({ tag: "cancelled", waitFirst: true }, "hold");
    await until(() => waiting.has("cancelled"), "step cancelled waiting", WAIT_MS);
    await cancelRun(fixture.workspace, cancelled.id, options);
    await release("cancelled");
    const cancelledRun = await waitForSettledRun(cancelled.id);
    assert.equal(cancelledRun.status, "cancelled");
    assert.deepEqual(await abandonedOnceOf("cancelled"), [
      { error: null, lastStepFailed: true, outcome: "cancelled" },
    ]);

    // A job without `onAbandon` fails as before (see the retry test); nothing else is called.
    assert.equal(abandoned.length, 3);
  });

  test("a cancel during the last retry ends the run cancelled, not failed", async () => {
    const started = await start({ tag: "last-retry" }, "fail-thrice");
    await until(() => waiting.has("last-retry"), "step last-retry waiting", WAIT_MS);
    await cancelRun(fixture.workspace, started.id, options);
    await release("last-retry");
    const settled = await waitForSettledRun(started.id);
    assert.equal(settled.status, "cancelled");
    assert.equal(settled.error, null);
    assert.equal(attempts.get("last-retry"), 3);
    assert.deepEqual(await abandonedOnceOf("last-retry"), [
      { error: null, lastStepFailed: true, outcome: "cancelled" },
    ]);
  });

  test("a queued run cancelled before it started whose clean-up step throws is abandoned once", async () => {
    const row = await insertQueued(
      { tag: "queued-throws", waitFirst: false },
      { actionId: "hold", jobId: "hold" },
    );
    const { run: cancelled } = await cancelRun(fixture.workspace, row.id, options);
    assert.equal(cancelled.status, "cancelled");
    // Driving it again afterwards claims nothing, so nothing is abandoned twice.
    const calls = await abandonedOnceOf("queued-throws");
    await driveRun(row.id, options);
    assert.deepEqual(abandonedOf("queued-throws"), calls);
    assert.deepEqual(calls, [{ error: null, lastStepFailed: true, outcome: "cancelled" }]);
    const after_ = await db.query.run.findFirst({ where: { id: row.id } });
    assert.equal(after_?.status, "cancelled");
  });

  test("a run refused because its plugin was turned off is abandoned without a failed step", async () => {
    await setPluginEnabled(fixture.workspace, { enabled: false, pluginId: "jobs-kit" }, options);
    try {
      const row = await insertQueued(
        { tag: "turned-off", waitFirst: false },
        { actionId: "hold", jobId: "hold" },
      );
      await driveRun(row.id, options);
      const settled = await waitForSettledRun(row.id);
      assert.equal(settled.status, "failed");
      assert.deepEqual(await abandonedOnceOf("turned-off"), [
        {
          error: "Jobs kit was turned off for this workspace.",
          lastStepFailed: false,
          outcome: "failed",
        },
      ]);
    } finally {
      await setPluginEnabled(fixture.workspace, { enabled: true, pluginId: "jobs-kit" }, options);
    }
  });

  test("a step that threw and whose retry is then refused tells onAbandon its last step failed", async () => {
    const started = await start({ tag: "refused-retry", waitFirst: true }, "hold");
    await until(() => waiting.has("refused-retry"), "step refused-retry waiting", WAIT_MS);
    // Turned off while the step is failing: its retry is refused.
    await setPluginEnabled(fixture.workspace, { enabled: false, pluginId: "jobs-kit" }, options);
    try {
      await release("refused-retry");
      const settled = await waitForSettledRun(started.id);
      assert.equal(settled.status, "failed");
      assert.equal(settled.error, "Jobs kit was turned off for this workspace.");
      assert.equal(settled.consecutiveFailures, 1);
      assert.deepEqual(await abandonedOnceOf("refused-retry"), [
        {
          error: "Jobs kit was turned off for this workspace.",
          lastStepFailed: true,
          outcome: "failed",
        },
      ]);
    } finally {
      await setPluginEnabled(fixture.workspace, { enabled: true, pluginId: "jobs-kit" }, options);
    }
  });

  test("a failed step's count is saved before the retry delay", async () => {
    const started = await start({ tag: "saved-count" }, "fail-thrice");
    const seenAt = await waitFor(
      async () => {
        const [row] = await db.select().from(run).where(eq(run.id, started.id));
        return row && row.consecutiveFailures >= 1 ? Date.now() : null;
      },
      { intervalMs: 20 },
    );
    // Seen while the 1 s delay ran: well before the retry started.
    const [, retriedAt = Number.POSITIVE_INFINITY] = await waitFor(() =>
      Promise.resolve(
        (attemptStarts.get("saved-count")?.length ?? 0) >= 2
          ? attemptStarts.get("saved-count")
          : null,
      ),
    );
    assert.ok(retriedAt - seenAt >= 500, `seen ${retriedAt - seenAt} ms before the retry`);
    await release("saved-count");
    const settled = await waitForSettledRun(started.id);
    assert.equal(settled.status, "failed");
    assert.equal(settled.consecutiveFailures, 3);
  });

  test("a cancel requested while a step runs wins over the failure that step reports", async () => {
    const started = await start({ tag: "late" }, "fail-late");
    await until(() => waiting.has("late"), "step late waiting", WAIT_MS);
    await cancelRun(fixture.workspace, started.id, options);
    await release("late");
    const settled = await waitForSettledRun(started.id);
    assert.equal(settled.status, "cancelled");
    assert.equal(settled.error, null);
    const { events } = await getRun(fixture.workspace, started.id);
    assert.deepEqual(
      events.map((event) => [event.level, event.message]),
      [
        ["info", "Cancellation requested by Test User."],
        ["error", "Every search provider failed."],
      ],
      "the failure is still logged",
    );

    const uncancelled = await start({ tag: "not-cancelled" }, "fail-late");
    await release("not-cancelled");
    const failed = await waitForSettledRun(uncancelled.id);
    assert.equal(failed.status, "failed");
    assert.equal(failed.error, "Every search provider failed.");
  });

  test("a ban fails the runs the person or their copilot started; an expired ban doesn't", async () => {
    const person = await createTestWorkspace("Banned");
    try {
      await db.insert(member).values({
        createdAt: new Date(),
        id: crypto.randomUUID(),
        organizationId: fixture.organizationId,
        role: "member",
        userId: person.userId,
      });
      const runBy = (type: "user" | "agent") =>
        insertQueued({ to: 1 }, { startedBy: { id: person.userId, name: "Banned", type } });

      await db
        .update(user)
        .set({ banExpires: new Date(Date.now() - 60_000), banned: true })
        .where(eq(user.id, person.userId));
      const expired = await runBy("user");
      await driveRun(expired.id, options);
      const unaffected = await waitForSettledRun(expired.id);
      assert.equal(unaffected.status, "completed");

      await db
        .update(user)
        .set({ banExpires: null, banned: true })
        .where(eq(user.id, person.userId));
      for (const type of ["user", "agent"] as const) {
        const row = await runBy(type);
        await driveRun(row.id, options);
        const settled = await waitForSettledRun(row.id);
        assert.equal(settled.status, "failed");
        assert.equal(settled.error, LOST_ACCESS);
        assert.equal(stepsTaken.get(row.id), undefined, "the job's step never ran");
      }
    } finally {
      await person.remove();
    }
  });

  test("acts with the starter's scopes: a key without records:write can't write via a run", async () => {
    const { apiKey: created } = await createApiKey(fixture.workspace, {
      name: "Reader",
      scopes: ["plugins:run", "records:read"],
    });
    const key = createWorkspaceContext({
      actor: { id: created.id, name: created.name, type: "api_key" },
      organizationId: fixture.organizationId,
      scopes: created.scopes,
    });
    const started = await startRun(
      {
        actionId: "write-cells",
        input: { attributeId: crypto.randomUUID(), object: "companies", recordId: "1" },
        jobId: "write-cells",
        pluginId: "jobs-kit",
        title: "Write",
        workspace: key,
      },
      options,
    );
    const stored = await db.query.run.findFirst({ where: { id: started.id } });
    assert.deepEqual(stored?.scopes, created.scopes);
    assert.deepEqual(stored?.startedBy, key.actor);
    const settled = await waitForSettledRun(started.id);
    assert.equal(settled.status, "failed");
    assert.equal(
      settled.error,
      "This plugin acts with the scopes of the key or connected app that started it, which doesn't have Change records (records:write).",
    );
  });

  test("lists runs newest first with a cursor, filtered by status", async () => {
    const first = await listRuns(fixture.workspace, { limit: 2 });
    assert.equal(first.runs.length, 2);
    assert.ok(first.nextCursor);
    const second = await listRuns(fixture.workspace, {
      cursor: first.nextCursor ?? undefined,
      limit: 100,
    });
    const all = [...first.runs, ...second.runs];
    assert.equal(new Set(all.map((entry) => entry.id)).size, all.length, "no duplicates");
    const created = all.map((entry) => entry.createdAt);
    assert.deepEqual(created, created.toSorted().toReversed());
    const failed = await listRuns(fixture.workspace, { limit: 100, status: "failed" });
    assert.ok(failed.runs.length >= 2);
    assert.ok(failed.runs.every((entry) => entry.status === "failed"));
    await assert.rejects(
      listRuns(fixture.workspace, { cursor: "garbage", limit: 5 }),
      hasCode("BAD_REQUEST"),
    );
  });

  test("the continue route needs the run's own bearer", async () => {
    const row = await insertQueued({ to: 1 });
    assert.equal(postContinue("not-a-uuid").status, 404);
    assert.equal(postContinue(row.id).status, 401);
    assert.equal(postContinue(row.id, continuationToken(crypto.randomUUID())).status, 401);
    assert.equal(postContinue(row.id, continuationToken(row.id)).status, 202);
    // The route drives the run with the app's registry, which doesn't have this test job.
    const settled = await waitForSettledRun(row.id);
    assert.equal(settled.error, "This run's plugin or job no longer exists.");
    await db.delete(run).where(eq(run.id, row.id));
  });
});

describe("background work in a request", () => {
  test("work started at once keeps the request alive for what it schedules after the response", async () => {
    // A stale run a request's maintenance resumes goes on past the response: what its later
    // steps schedule (event deliveries, runs they start) must keep the invocation alive too.
    const ran = new EventTarget();
    let lateDone = false;
    await inRequestScope(() => {
      startBackground(async () => {
        const firstRan = once(ran, "first");
        scheduleBackground(() => {
          ran.dispatchEvent(new Event("first"));
          return Promise.resolve();
        }, "first");
        await firstRan;
        // Everything scheduled until now has run: the response's own callbacks are done.
        await sleep(20);
        scheduleBackground(async () => {
          await sleep(50);
          lateDone = true;
        }, "late");
      }, "resumed");
      return Promise.resolve();
    });
    assert.ok(lateDone, "the request was kept alive until the work scheduled late was done");
  });
});
