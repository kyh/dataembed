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
 * pool connection), an error that only looks like a lost connection (the slot is freed at once),
 * and a connection cut on our side only, whose transaction the server keeps open until it is
 * ended (the replay ends it, and only it).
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
const { bookkeepingTransaction, endOurTransaction, writeWithBookkeeping } =
  await import("./write-bookkeeping");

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
    // Every slot is free: four transactions of four workspaces all start at once.
    const startedAt: number[] = [];
    const began = Date.now();
    await Promise.all(
      ["w1", "w2", "w3", "w4"].map((workspaceId) =>
        bookkeepingTransaction(
          async (tx) => {
            startedAt.push(Date.now() - began);
            await tx.execute(sql`SELECT pg_sleep(0.3)`);
          },
          { workspaceId },
        ),
      ),
    );
    assert.equal(startedAt.length, 4);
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
