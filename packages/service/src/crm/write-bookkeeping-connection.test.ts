// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import postgres from "postgres";

import type { PgProxyConnection } from "../testing/pg-proxy";
import { startPgProxy, targetOf } from "../testing/pg-proxy";

/**
 * Our bookkeeping's connection breaking under it: lost while a transaction runs (the driver then
 * fails the ROLLBACK or COMMIT it would send, instead of crashing the process or poisoning the
 * pool connection, and never sends it on the session the pool reconnects in its place), an error
 * that only looks like a lost connection (the slot is freed at once), and a connection cut on our
 * side only, whose transaction the server keeps open until it is ended (the replay ends it, and
 * only it).
 *
 * The app database is reached through a proxy that breaks connections on cue. `@repo/db` reads
 * POSTGRES_URL once, when first loaded, so everything that uses it is imported after the proxy
 * is up (this file runs in a process of its own).
 */
const appUrl = process.env.TEST_POSTGRES_URL;
const skip = appUrl ? false : "TEST_POSTGRES_URL is unset";

const appProxy = appUrl ? await startPgProxy(targetOf(appUrl)) : null;
if (appUrl && appProxy) {
  process.env.POSTGRES_URL = appProxy.urlFor(appUrl);
}
const { and, eq, sql } = await import("@repo/db");
const { db } = await import("@repo/db/drizzle-client");
const { recordEvent, recordValue } = await import("@repo/db/drizzle-schema");
const { closeTestPools, createTestWorkspace } = await import("../testing/workspace-fixture");
const { createAttribute } = await import("./attributes");
const { ensureWorkspace } = await import("./bootstrap");
const { getObject } = await import("./objects");
const { writeOverlayRows } = await import("./overlay");
const {
  BOOKKEEPING_MAX_OPEN_EXTERNAL,
  BOOKKEEPING_MAX_OPEN_FAST,
  bookkeepingTransaction,
  endOurTransaction,
  writeWithBookkeeping,
} = await import("./write-bookkeeping");

type TestWorkspace = Awaited<ReturnType<typeof createTestWorkspace>>;

/** Whether a backend with this pid is running. */
const isRunning = async (pid: number) => {
  const rows = await db.execute(sql`SELECT 1 FROM pg_stat_activity WHERE pid = ${pid}`);
  return rows.length > 0;
};

/** Collects uncaught exceptions while `work` runs. */
const catchingUncaught = async (work: () => Promise<void>) => {
  const uncaught: Error[] = [];
  const record = (cause: Error) => {
    uncaught.push(cause);
  };
  process.on("uncaughtException", record);
  try {
    await work();
    // Anything the driver throws asynchronously lands within a tick or two.
    await sleep(200);
  } finally {
    process.off("uncaughtException", record);
  }
  return uncaught;
};

/** How a promise settled, without ever rejecting (so a late failure is never unhandled). */
const settled = async (work: Promise<unknown>) => {
  try {
    return { error: null, value: await work };
  } catch (error) {
    return { error, value: null };
  }
};

/** Opens all ten connections of the app pool, so a lost one is reconnected, not a new one. */
const warmPool = () =>
  Promise.all(Array.from({ length: 10 }, () => db.execute(sql`SELECT pg_sleep(0.2)`)));

/** Keeps nine of the app pool's ten connections busy, so the next one asked for is the tenth. */
const occupyNine = () =>
  Promise.all(Array.from({ length: 9 }, () => db.execute(sql`SELECT pg_sleep(2.5)`)));

/** The connection a proxy rule last saw (null until it fired). */
interface SeenConnection {
  current: PgProxyConnection | null;
}

/** Watches for the next bookkeeping transaction's connection. */
const watchOurs = () => {
  const seen: SeenConnection = { current: null };
  appProxy?.addRule({
    action: { kind: "observe" },
    match: /pg_current_xact_id/u,
    onFire: (connection) => {
      seen.current = connection;
    },
    once: true,
  });
  return seen;
};

/** Loses a connection on both sides (the server ends the session, the client sees it go). */
const lose = (connection: PgProxyConnection | null) => {
  assert.ok(connection, "the bookkeeping's connection was seen");
  connection.client.destroy();
  connection.upstream.destroy();
};

/** How long `work` took, and how it failed (null when it succeeded). */
const timed = async (work: Promise<unknown>) => {
  const started = Date.now();
  try {
    await work;
    return { error: null, ms: Date.now() - started };
  } catch (error) {
    return { error, ms: Date.now() - started };
  }
};

describe("bookkeeping when its connection breaks", { skip }, () => {
  let fixture: TestWorkspace;
  let objectId = "";
  let noteId = "";

  before(async () => {
    fixture = await createTestWorkspace("Broken Connections");
    await ensureWorkspace(fixture.organizationId);
    const people = await getObject(fixture.workspace, "people");
    objectId = people.object.id;
    const { attribute } = await createAttribute(fixture.workspace, {
      config: {},
      label: "Note",
      objectId,
      type: "text",
    });
    noteId = attribute.id;
  });

  after(async () => {
    appProxy?.clearRules();
    try {
      await fixture.remove();
    } finally {
      await closeTestPools();
      await appProxy?.close();
    }
  });

  /**
   * A write of record `recordId` whose bookkeeping is a note and an `updated` event; `source`
   * stands in for the source's work after `beforeCommit` (its COMMIT).
   */
  const write = (recordId: string, source: () => Promise<void> = () => Promise.resolve()) =>
    writeWithBookkeeping<string, [id: string]>({
      bookkeeping: async (tx, _attempt, id) => {
        await writeOverlayRows(tx, fixture.organizationId, objectId, [
          {
            attributeId: noteId,
            error: null,
            provenance: null,
            recordId: id,
            status: "idle",
            value: `note of ${id}`,
          },
        ]);
        await tx.insert(recordEvent).values({
          actor: fixture.workspace.actor,
          changes: [],
          kind: "updated",
          objectId,
          organizationId: fixture.organizationId,
          recordId: id,
        });
        return [id];
      },
      label: "Broken connection (test)",
      lane: "external",
      sourceWrite: async (beforeCommit) => {
        await beforeCommit(recordId);
        await source();
        return recordId;
      },
      workspaceId: fixture.organizationId,
    });

  const bookkeepingOf = async (recordId: string) => {
    const events = await db
      .select({ id: recordEvent.id })
      .from(recordEvent)
      .where(and(eq(recordEvent.objectId, objectId), eq(recordEvent.recordId, recordId)));
    const notes = await db
      .select({ value: recordValue.value })
      .from(recordValue)
      .where(and(eq(recordValue.objectId, objectId), eq(recordValue.recordId, recordId)));
    return { events: events.length, notes: notes.map((row) => row.value) };
  };

  test("a connection lost mid-transaction fails the write, and the pool keeps every connection", async () => {
    // More losses than the pool has connections: none of them may be lost for good.
    const losses = 12;
    const uncaught = await catchingUncaught(async () => {
      for (let index = 0; index < losses; index += 1) {
        appProxy?.addRule({ action: { kind: "kill" }, match: /pg_current_xact_id/u, once: true });
        await assert.rejects(write(`lost-${index}`), (error: Error) =>
          /CONNECTION_CLOSED|CONNECTION_DESTROYED/u.test(String(error)),
        );
      }
    });
    assert.deepEqual(uncaught, []);
    const all = await timed(
      Promise.all(Array.from({ length: 12 }, () => db.execute(sql`SELECT pg_sleep(0.3)`))),
    );
    assert.equal(all.error, null);
    assert.ok(all.ms < 3000, `12 queries took ${all.ms} ms`);
    // All ten connections serve queries side by side.
    const parallel = await timed(
      Promise.all(Array.from({ length: 10 }, () => db.execute(sql`SELECT pg_sleep(0.5)`))),
    );
    assert.equal(parallel.error, null);
    assert.ok(parallel.ms < 950, `10 parallel queries took ${parallel.ms} ms`);
    assert.deepEqual(await bookkeepingOf("lost-0"), { events: 0, notes: [] });
    // And a write afterwards goes through.
    await write("after-losses");
    assert.deepEqual(await bookkeepingOf("after-losses"), {
      events: 1,
      notes: ["note of after-losses"],
    });
  });

  test("an error that only looks like a lost connection fails the write and frees its slot", async () => {
    const looksLost = Object.assign(new Error("not really lost"), { code: "ECONNRESET" });
    const failed = await timed(
      writeWithBookkeeping<string, [id: string]>({
        bookkeeping: () => Promise.reject(looksLost),
        label: "Looks lost (test)",
        lane: "external",
        sourceWrite: async (beforeCommit) => {
          await beforeCommit("looks-lost");
          return "looks-lost";
        },
        workspaceId: fixture.organizationId,
      }),
    );
    assert.equal(failed.error, looksLost);
    assert.ok(failed.ms < 1000, `the write failed after ${failed.ms} ms`);
    const direct = await timed(
      bookkeepingTransaction(() => Promise.reject(looksLost), {
        workspaceId: fixture.organizationId,
      }),
    );
    assert.equal(direct.error, looksLost);
    // Every slot of both lanes is free: a transaction per slot, each of its own workspace, all
    // start at once.
    const startedAt: number[] = [];
    const began = Date.now();
    const hold = async (tx: { execute: typeof db.execute }) => {
      startedAt.push(Date.now() - began);
      await tx.execute(sql`SELECT pg_sleep(0.3)`);
    };
    await Promise.all([
      ...Array.from({ length: BOOKKEEPING_MAX_OPEN_FAST }, (_, index) =>
        bookkeepingTransaction(hold, { workspaceId: `fast-${index}` }),
      ),
      ...Array.from({ length: BOOKKEEPING_MAX_OPEN_EXTERNAL }, (_, index) =>
        writeWithBookkeeping<string, []>({
          bookkeeping: async (tx) => {
            await hold(tx);
            return [];
          },
          label: "Holds a slot (test)",
          lane: "external",
          sourceWrite: async (beforeCommit) => {
            await beforeCommit();
            return "held";
          },
          workspaceId: `external-${index}`,
        }),
      ),
    ]);
    assert.equal(startedAt.length, BOOKKEEPING_MAX_OPEN_FAST + BOOKKEEPING_MAX_OPEN_EXTERNAL);
    assert.ok(Math.max(...startedAt) < 250, `started after ${startedAt.join(", ")} ms`);
  });

  test("a connection cut on our side only is ended, and the bookkeeping replayed", async () => {
    const logged: string[] = [];
    const logError = console.error;
    console.error = (...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    };
    let ours: PgProxyConnection | null = null;
    appProxy?.addRule({
      action: { kind: "observe" },
      match: /pg_current_xact_id/u,
      onFire: (connection) => {
        ours = connection;
      },
      once: true,
    });
    try {
      const uncaught = await catchingUncaught(async () => {
        const outcome = await timed(
          write("half-open", async () => {
            // The path to our database breaks on our side only (a NAT or load balancer
            // dropping it): the server keeps our transaction open, idle.
            const cut: PgProxyConnection | null = ours;
            cut?.client.destroy();
            await sleep(500);
          }),
        );
        assert.equal(outcome.error, null);
        assert.ok(outcome.ms < 3000, `the write took ${outcome.ms} ms`);
      });
      assert.deepEqual(uncaught, []);
    } finally {
      console.error = logError;
    }
    assert.ok(ours, "the bookkeeping's connection was seen");
    assert.deepEqual(logged, [], "no split logged");
    assert.deepEqual(await bookkeepingOf("half-open"), {
      events: 1,
      notes: ["note of half-open"],
    });
  });

  /** Another request's transaction: an event per step for `recordId`, `pauseMs` between. */
  const otherTransaction = (recordId: string, pauseMs: number, fail: boolean) =>
    db.transaction(async (tx) => {
      const step = () =>
        tx.insert(recordEvent).values({
          actor: fixture.workspace.actor,
          changes: [],
          kind: "comment",
          objectId,
          organizationId: fixture.organizationId,
          recordId,
        });
      await step();
      await sleep(pauseMs);
      await step();
      if (fail) {
        throw new Error("the other transaction fails");
      }
      return "committed";
    });

  test("a lost transaction's COMMIT never lands in the transaction its connection runs next", async () => {
    await warmPool();
    const ours = watchOurs();
    let busy: Promise<unknown> = Promise.resolve();
    let other = settled(Promise.resolve());
    await write("stale-commit", async () => {
      // Lost while ours waits, prepared, for the source's decision.
      lose(ours.current);
      await sleep(100);
      // The pool reconnects that same connection for another request's transaction, which then
      // fails: our COMMIT, sent once the source commits, must not commit its first step.
      busy = occupyNine();
      await sleep(50);
      other = settled(otherTransaction("stale-commit-other", 1200, true));
      await sleep(400);
    });
    const outcome = await other;
    await busy;
    assert.match(String(outcome.error), /the other transaction fails/u);
    assert.deepEqual(await bookkeepingOf("stale-commit-other"), { events: 0, notes: [] });
    // Ours is replayed in a transaction of its own.
    assert.deepEqual(await bookkeepingOf("stale-commit"), {
      events: 1,
      notes: ["note of stale-commit"],
    });
  });

  test("a lost transaction's ROLLBACK never lands in the transaction its connection runs next", async () => {
    await warmPool();
    const ours = watchOurs();
    let busy: Promise<unknown> = Promise.resolve();
    let other = settled(Promise.resolve());
    await write("stale-rollback", async () => {
      lose(ours.current);
      await sleep(100);
      busy = occupyNine();
      await sleep(50);
      // Still open when our wait for the source runs out (3 s) and ours rolls back.
      other = settled(otherTransaction("stale-rollback-other", 3500, false));
      // The source's COMMIT outlasts our wait.
      await sleep(4500);
    });
    const outcome = await other;
    await busy;
    assert.deepEqual(outcome, { error: null, value: "committed" });
    assert.deepEqual(await bookkeepingOf("stale-rollback-other"), { events: 2, notes: [] });
    assert.deepEqual(await bookkeepingOf("stale-rollback"), {
      events: 1,
      notes: ["note of stale-rollback"],
    });
  });

  test("a lost transaction's ROLLBACK never undoes another write's bookkeeping", async () => {
    await warmPool();
    const ours = watchOurs();
    let busy: Promise<unknown> = Promise.resolve();
    let victim = settled(Promise.resolve());
    const failed = await settled(
      write("stale-victim-lost", async () => {
        lose(ours.current);
        await sleep(100);
        busy = occupyNine();
        await sleep(50);
        // Another write prepares its bookkeeping on the reconnected connection...
        victim = settled(write("stale-victim", () => sleep(1500)));
        await sleep(400);
        // ...when this source fails: ours rolls back, its ROLLBACK must go nowhere.
        throw new Error("the source failed");
      }),
    );
    const outcome = await victim;
    await busy;
    assert.match(String(failed.error), /the source failed/u);
    assert.deepEqual(outcome, { error: null, value: "stale-victim" });
    assert.deepEqual(await bookkeepingOf("stale-victim"), {
      events: 1,
      notes: ["note of stale-victim"],
    });
    assert.deepEqual(await bookkeepingOf("stale-victim-lost"), { events: 0, notes: [] });
  });

  test("ending one of our transactions never ends another session", async () => {
    // A connection of its own, outside the pools (one ended here isn't handed back to them).
    const other = postgres(appUrl ?? "", { max: 1, onnotice: () => null });
    try {
      await other.unsafe("BEGIN");
      const [row] = await other.unsafe(
        `SELECT pg_current_xact_id()::text AS "xid", pg_backend_pid() AS "pid", now()::text AS "startedAt"`,
      );
      const pid = Number(row?.pid);
      const xid = String(row?.xid);
      const startedAt = String(row?.startedAt);
      // Another transaction id (an earlier one that already ended, say) on that backend.
      const earlier = (BigInt(xid) - 1n).toString();
      assert.equal(await endOurTransaction({ pid, startedAt, xid: earlier }), false);
      const [alive] = await other.unsafe("SELECT 1 AS one");
      assert.equal(alive?.one, 1);
      assert.equal(await isRunning(pid), true);
      // Its own transaction id ends it.
      assert.equal(await endOurTransaction({ pid, startedAt, xid }), true);
      for (let wait = 0; wait < 40 && (await isRunning(pid)); wait += 1) {
        await sleep(50);
      }
      assert.equal(await isRunning(pid), false);
    } finally {
      await other.end({ timeout: 1 });
    }
  });
});
