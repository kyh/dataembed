// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { after, afterEach, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import postgres from "postgres";

import type { PgProxyConnection } from "../testing/pg-proxy";
import { COMMIT, startPgProxy, targetOf } from "../testing/pg-proxy";
import type { Timed } from "../testing/timing";
import { timed, until } from "../testing/timing";

/**
 * Bookkeeping when the path to our database breaks (`bookkeeping.ts`): a connection cut before,
 * during or right after an attempt (on both sides, or on ours only, leaving a half-open orphan
 * the server ends itself), a reply that stalls, a path that black-holes, our database gone for a
 * while after a source COMMIT, and the driver patch that keeps a lost transaction's COMMIT or
 * ROLLBACK off the connection the pool reconnects in its place.
 *
 * Our database is reached through a proxy that breaks connections on cue. `@repo/db` reads
 * POSTGRES_URL once, when first loaded, so everything that uses it is imported after the proxy
 * is up (this file runs in a process of its own). Every session here defaults to REPEATABLE READ
 * (a startup parameter in the URL), as a role or database can: bookkeeping runs in read committed
 * anyway (C12). New connections give up after 3 s (`connect_timeout`), so an unreachable
 * database fails a read in 3 s instead of 30.
 */
const appUrl = process.env.TEST_POSTGRES_URL;
// Nothing that loads `@repo/db` may be imported statically (see above).
const skip = appUrl ? false : "TEST_POSTGRES_URL is unset";

const appProxy = appUrl ? await startPgProxy(targetOf(appUrl)) : null;
if (appUrl && appProxy) {
  const proxied = new URL(appProxy.urlFor(appUrl));
  proxied.searchParams.set("default_transaction_isolation", "repeatable read");
  // While our database is unreachable, a new connection gives up after 3 s, not postgres.js's
  // default 30 (C8, C9).
  proxied.searchParams.set("connect_timeout", "3");
  process.env.POSTGRES_URL = proxied.toString();
}
const { and, eq, sql } = await import("@repo/db");
const { db } = await import("@repo/db/drizzle-client");
const { recordEvent, recordValue } = await import("@repo/db/drizzle-schema");
const { createConnectedFixture } = await import("../testing/connected-source");
const { bootstrapTestWorkspace, closeTestPools, createTestWorkspace } =
  await import("../testing/workspace-fixture");
const { routerClientFor } = await import("../testing/router-client");
const { fakeSession } = await import("../testing/session");
const { createAttribute } = await import("./attributes");
const { BOOKKEEPING_BUDGET_MS, INTENT_MAX_BYTES, SEQ_DEADLINE_MS } = await import("./bookkeeping");
const { sweepIntents } = await import("./bookkeeping-recovery");
const { deleteObject, getObject } = await import("./objects");
const { deleteRecords, READ_BACK_DEADLINE_MS, setRecordCells, updateRecord, updateRecords } =
  await import("./records");
const { createRecord, overlayAttribute } = await import("../testing/records");
const { managedSchemaName } = await import("../datasource/managed/schema-manager");
const { REFUSE, withAppTrigger } = await import("../testing/app-trigger");
const { createSwitch, dropIntents, intentsDueNow, intentsOf } =
  await import("../testing/record-state");
const { quoteIdent } = await import("../datasource/postgres/sql");
const { TRANSACTION_SETTINGS } = await import("@repo/db/session-limits");
const { WORKSPACE_HEADER } = await import("@repo/contract/workspace/workspace-schema");

type ConnectedFixture = Awaited<ReturnType<typeof createConnectedFixture>>;
type TestWorkspace = Awaited<ReturnType<typeof createTestWorkspace>>;

/** The first statement of every attempt of ours (bookings, intents, sweeps): its settings. */
const ATTEMPT = /set_config\('lock_timeout', '250', true\)/u;
/** A booking attempt's first lock (right after its settings): where a booking starts. */
const BOOKING = /from "organization" where "organization"\."id" = \$1 for key share/u;
const EVENT_INSERT = /insert into "record_event"/u;
const CELL_UPSERT = /insert into "record_value"/u;
/** The intent a write with a source part records in its source transaction, taking its seq. */
const INTENT_INSERT = /INSERT INTO public\.record_write_intent/u;
const CELL_READ = /from "record_value" where/u;
/**
 * What a workspace's removal meets from the writes and DDL around it, and tries again on: a
 * serialization failure (this file's sessions default to REPEATABLE READ, where the delete's
 * cascade fails on a row a delivery clearing its events' announcement marks changed since its
 * snapshot, instead of waiting for it) or a deadlock (with another suite's trigger DDL).
 */
const REMOVAL_RETRIED: ReadonlySet<string> = new Set(["40001", "40P01"]);
/** How long a workspace's removal keeps trying again. */
const REMOVAL_RETRY_MS = 20_000;
/**
 * How long the suite's cleanup waits on a connection before it ends them all, so whatever waits
 * on one fails at once and the cleanup goes on.
 */
const CLEANUP_STALL_MS = 60_000;

/** Removes a test workspace, again on a serialization failure or a deadlock, for a while. */
const removeWorkspace = async (owner: TestWorkspace) => {
  const deadline = Date.now() + REMOVAL_RETRY_MS;
  for (;;) {
    try {
      await owner.remove();
      return;
    } catch (error) {
      const failure = error instanceof Error && error.cause instanceof Error ? error.cause : error;
      const retried =
        failure instanceof postgres.PostgresError && REMOVAL_RETRIED.has(failure.code);
      if (!retried || Date.now() > deadline) {
        throw error;
      }
    }
    await sleep(200);
  }
};

/**
 * Removes a connected fixture: its workspace (`removeWorkspace`), then the rest whether or not
 * that went through, as its own `remove` ends its customer connection in any case.
 */
const removeFixture = async (connected: ConnectedFixture) => {
  try {
    await removeWorkspace(connected.owner);
  } finally {
    await connected.remove();
  }
};

/** Runs every cleanup step in turn, whichever failed before it, then throws what failed. */
const runAll = async (...steps: readonly (() => Promise<void> | void)[]) => {
  const failures: unknown[] = [];
  for (const step of steps) {
    try {
      await step();
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length > 0) {
    throw new AggregateError(failures, "Cleaning up failed.");
  }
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

/** Counts the booking attempts that start while it is on (each sends `BOOKING` once). */
const countAttempts = () => {
  const counter = { attempts: 0 };
  appProxy?.addRule({
    action: { kind: "observe" },
    match: BOOKING,
    onFire: () => {
      counter.attempts += 1;
    },
  });
  return counter;
};

/** Loses a connection on both sides (the server ends the session, the client sees it go). */
const lose = (connection: PgProxyConnection | null) => {
  assert.ok(connection, "the connection was seen");
  connection.client.destroy();
  connection.upstream.destroy();
};

/**
 * Opens all ten connections of the app pool, so a lost one is reconnected, not a new one. A
 * connection an earlier test broke fails its query once: it is retried, reconnected.
 */
const warmPool = async () => {
  for (let tries = 0; ; tries += 1) {
    const outcomes = await Promise.allSettled(
      Array.from({ length: 10 }, () => db.execute(sql`SELECT pg_sleep(0.2)`)),
    );
    const failed = outcomes.find((outcome) => outcome.status === "rejected");
    if (!failed) {
      return;
    }
    if (tries >= 5) {
      throw failed.reason;
    }
  }
};

/** Other requests during an outage: ten queries of the app pool at a time, until it is over. */
const failingRequests = async (outage: { over: boolean }) => {
  while (!outage.over) {
    await Promise.allSettled(Array.from({ length: 10 }, () => db.execute(sql`SELECT 1`)));
  }
};

/**
 * Makes our database unreachable (every message cut) from the next booking on, so after the
 * source COMMIT: for good, or for `forMs` while other requests keep failing too, as in a restart.
 * `done` settles once those have stopped.
 */
const downFromNextBooking = (forMs: number | null) => {
  const outage = { done: Promise.resolve(), over: false };
  appProxy?.addRule({
    action: { kind: "observe" },
    match: BOOKING,
    onFire: () => {
      appProxy.addRule({ action: { kind: "kill" }, match: /[\s\S]/u });
      if (forMs !== null) {
        outage.done = failingRequests(outage);
        setTimeout(() => {
          outage.over = true;
          appProxy.clearRules();
        }, forMs);
      }
    },
    once: true,
  });
  return outage;
};

/** Forwards the next intent's COMMIT and loses its reply; then runs `andThen` (if any). */
const loseIntentReply = (andThen?: () => void) => {
  appProxy?.addRule({
    action: { kind: "observe" },
    inTransaction: INTENT_INSERT,
    match: COMMIT,
    onFire: (connection) => {
      setImmediate(() => {
        connection.client.resetAndDestroy();
      });
      andThen?.();
    },
    once: true,
  });
};

/** Asserts that a write failed with `code`: nothing was saved. */
const unsaved = (outcome: Timed<unknown>, code: string) => {
  assert.ok(
    outcome.error && "code" in outcome.error && outcome.error.code === code,
    String(outcome.error),
  );
};

/** Keeps nine of the app pool's ten connections busy, so the next one asked for is the tenth. */
const occupyNine = () =>
  Promise.all(Array.from({ length: 9 }, () => db.execute(sql`SELECT pg_sleep(2.5)`)));

describe("bookkeeping when the connection to our database breaks", { skip }, () => {
  let fixture: ConnectedFixture;
  let managed: TestWorkspace;
  let managedObjectId = "";
  let managedNote = "";
  let objectId = "";
  let nameId = "";
  let noteId = "";

  before(async () => {
    // The customer's database is reached directly: only ours is behind the proxy.
    fixture = await createConnectedFixture(
      (S) => `CREATE TABLE ${S}.people (id int PRIMARY KEY, name text NOT NULL);
              INSERT INTO ${S}.people SELECT i, 'Person ' || i FROM generate_series(1, 50) AS i;
              CREATE TABLE ${S}.wide (id int PRIMARY KEY, a text, b text, c text);
              INSERT INTO ${S}.wide (id) SELECT generate_series(1, 500);`,
      ["people", "wide"],
    );
    const people = await getObject(fixture.owner.workspace, "people");
    objectId = people.object.id;
    nameId = people.attributes.find((row) => row.columnName === "name")?.id ?? "";
    noteId = await overlayAttribute(fixture.owner.workspace, objectId);
    managed = await createTestWorkspace("Broken connections");
    await bootstrapTestWorkspace(managed.organizationId);
    const managedPeople = await getObject(managed.workspace, "people");
    managedObjectId = managedPeople.object.id;
    managedNote = await overlayAttribute(managed.workspace, managedObjectId);
  });

  afterEach(() => {
    appProxy?.clearRules();
  });

  /** Ends the suite's pools and its connection to the customer database. */
  const endConnections = () => runAll(closeTestPools, () => fixture.customer.end({ timeout: 1 }));

  // Whatever fails or stalls in it, the cleanup ends every connection and the proxy, so the
  // process exits.
  after(async () => {
    appProxy?.clearRules();
    appProxy?.releaseStuck();
    // A removal waiting on a lock for good fails once its connection is ended, and the cleanup
    // goes on. Its way out may open a pool again, so this repeats until the cleanup is done.
    const watchdog = setInterval(() => {
      endConnections().catch(() => null);
    }, CLEANUP_STALL_MS);
    // Every step runs and every failure is reported, a removal's too when closing fails as well.
    await runAll(
      () => removeWorkspace(managed),
      () => removeFixture(fixture),
      () => clearInterval(watchdog),
      endConnections,
      () => appProxy?.close(),
    );
  });

  /** Sets connected record `recordId`'s name and note. */
  const write = (recordId: string, value: string) =>
    updateRecord(fixture.owner.workspace, {
      object: "people",
      recordId,
      values: { [nameId]: value, [noteId]: value },
    });

  /** A connected record's events and notes, as stored. */
  const bookkeepingOf = async (recordId: string, object = objectId) => {
    const events = await db
      .select({ kind: recordEvent.kind })
      .from(recordEvent)
      .where(and(eq(recordEvent.objectId, object), eq(recordEvent.recordId, recordId)));
    const notes = await db
      .select({ value: recordValue.value })
      .from(recordValue)
      .where(and(eq(recordValue.objectId, object), eq(recordValue.recordId, recordId)));
    return { events: events.length, notes: notes.map((row) => row.value) };
  };

  /** The customer's row's name. */
  const nameOf = async (recordId: string) => {
    const [row] = await fixture.customer.unsafe(
      `SELECT name FROM ${fixture.S}.people WHERE id = $1`,
      [Number(recordId)],
    );
    return row ? String(row.name) : null;
  };

  test("C1 a connection cut as a booking starts is retried, and the pool keeps every connection", async () => {
    const uncaught = await catchingUncaught(async () => {
      for (let index = 0; index < 12; index += 1) {
        appProxy?.addRule({ action: { kind: "kill" }, match: BOOKING, once: true });
        const outcome = await write(String(index + 1), `cut ${index}`);
        assert.equal(outcome.warning, undefined);
      }
    });
    assert.deepEqual(uncaught, []);
    for (let index = 0; index < 12; index += 1) {
      assert.deepEqual(await bookkeepingOf(String(index + 1)), {
        events: 1,
        notes: [`cut ${index}`],
      });
    }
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
  });

  for (const [name, cut] of [
    ["C2 both sides", "kill"],
    ["C3 our side only (half-open)", "killClient"],
  ] as const) {
    test(`${name}: a connection cut after the upsert, before COMMIT, books once the orphan's locks free`, async () => {
      const recordId = cut === "kill" ? "20" : "21";
      appProxy?.addRule({
        action: { kind: cut },
        inTransaction: CELL_UPSERT,
        match: EVENT_INSERT,
        once: true,
      });
      const outcome = await timed(write(recordId, name));
      assert.equal(outcome.error, null, String(outcome.error));
      assert.equal(outcome.value?.warning, undefined);
      assert.ok(outcome.ms < 7000, `booked after ${outcome.ms} ms`);
      assert.deepEqual(await bookkeepingOf(recordId), { events: 1, notes: [name] });
    });
  }

  test("C3b a half-open cut between a statement's two halves: the orphan is ended at once, and the retry books", async () => {
    // postgres.js sends a statement with parameters in two halves: its text (Parse, Describe),
    // then, once the server described it, the values and Execute (Bind). Cut our side right
    // before the Bind of the attempt's check for an earlier booking (every lock is held by then):
    // the backend waits for it, neither idle nor running a statement, so no timeout of its own
    // ends it.
    let port = 0;
    appProxy?.addRule({
      action: { kind: "killClient" },
      inTransaction: /from "record_event" where "record_event"\."write_id"/u,
      match: /^B/u,
      onFire: (connection) => {
        port = connection.upstream.localPort ?? 0;
      },
      once: true,
    });
    const direct = postgres(appUrl ?? "", { max: 1, onnotice: () => null });
    try {
      const outcome = await timed(write("27", "between halves"));
      const orphans = await direct.unsafe(
        "SELECT pid FROM pg_stat_activity WHERE client_port = $1 AND client_addr IS NOT NULL",
        [port],
      );
      // Clean up after a regression (the orphan would block removing the fixture).
      await direct.unsafe(
        "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE client_port = $1 AND client_addr IS NOT NULL",
        [port],
      );
      assert.ok(port > 0, "the cut fired");
      assert.equal(orphans.length, 0, "the orphan was ended");
      assert.equal(outcome.error, null, String(outcome.error));
      assert.equal(outcome.value?.warning, undefined);
      assert.ok(outcome.ms < 4000, `booked after ${outcome.ms} ms`);
      assert.deepEqual(await bookkeepingOf("27"), { events: 1, notes: ["between halves"] });
    } finally {
      await direct.end({ timeout: 1 });
    }
  });

  test("C4/G9a a booking COMMIT that went through before the connection broke is resolved committed: one attempt", async () => {
    const attempts = countAttempts();
    appProxy?.addRule({
      action: { kind: "observe" },
      inTransaction: EVENT_INSERT,
      match: COMMIT,
      // Forwarded (the server commits), but the reply never reaches us.
      onFire: (connection) => {
        connection.client.destroy();
      },
      once: true,
    });
    const outcome = await timed(write("22", "committed"));
    assert.equal(outcome.error, null, String(outcome.error));
    assert.equal(outcome.value?.warning, undefined);
    assert.equal(attempts.attempts, 1, "resolved on a dedicated connection, not retried");
    assert.deepEqual(await bookkeepingOf("22"), { events: 1, notes: ["committed"] });
    assert.deepEqual(await intentsOf(objectId), [], "the booking deleted the intent");

    // A write without a source part alike: its COMMIT's outcome is learned, and it succeeds.
    const overlayAttempts = countAttempts();
    appProxy?.addRule({
      action: { kind: "observe" },
      inTransaction: EVENT_INSERT,
      match: COMMIT,
      onFire: (connection) => {
        connection.client.destroy();
      },
      once: true,
    });
    const overlay = await timed(
      updateRecord(fixture.owner.workspace, {
        object: "people",
        recordId: "22",
        values: { [noteId]: "overlay committed" },
      }),
    );
    assert.equal(overlay.error, null, String(overlay.error));
    assert.equal(overlayAttempts.attempts, 1);
    assert.deepEqual(await bookkeepingOf("22"), { events: 2, notes: ["overlay committed"] });
  });

  test("G9b booking COMMITs cut before they reach our database, for the whole budget: nothing booked, the intent kept", async () => {
    appProxy?.addRule({ action: { kind: "kill" }, inTransaction: EVENT_INSERT, match: COMMIT });
    const committed = await timed(write("31", "cut"));
    const overlay = await timed(
      updateRecord(fixture.owner.workspace, {
        object: "people",
        recordId: "32",
        values: { [noteId]: "cut" },
      }),
    );
    appProxy?.clearRules();
    assert.equal(committed.error, null, String(committed.error));
    assert.equal(committed.value?.warning?.code, "RECORDING_DELAYED");
    assert.equal(await nameOf("31"), "cut", "the source change stands");
    const intents = await intentsOf(objectId);
    assert.equal(intents.length, 1, "the committed write's intent is kept for the sweep");
    unsaved(overlay, "SERVICE_UNAVAILABLE");
    assert.equal(overlay.error?.message, "Couldn't save the change. Try again.");
    assert.deepEqual(await bookkeepingOf("31"), { events: 0, notes: [] });
    assert.deepEqual(await bookkeepingOf("32"), { events: 0, notes: [] });
    await dropIntents(objectId);
  });

  test("G9c a booking COMMIT whose outcome our database can't tell for the resolution budget: saving again is safe", async () => {
    const refusing = new EventTarget();
    const reopened = once(refusing, "reopened");
    appProxy?.addRule({
      action: { kind: "observe" },
      inTransaction: EVENT_INSERT,
      match: COMMIT,
      onFire: (connection) => {
        connection.client.destroy();
        // Every new connection (the resolution's included) is refused for 8 s.
        appProxy.addRule({ action: { kind: "kill" }, match: /[\s\S]/u });
        setTimeout(() => {
          appProxy.clearRules();
          refusing.dispatchEvent(new Event("reopened"));
        }, 8000);
      },
      once: true,
    });
    const overlay = await timed(
      updateRecord(fixture.owner.workspace, {
        object: "people",
        recordId: "33",
        values: { [noteId]: "unknown" },
      }),
    );
    unsaved(overlay, "SERVICE_UNAVAILABLE");
    assert.equal(
      overlay.error?.message,
      "Couldn't confirm the change was saved. Saving it again is safe.",
    );
    await reopened;
    // It was saved: saving it again re-applies it harmlessly (the activity lists it set again).
    assert.deepEqual(await bookkeepingOf("33"), { events: 1, notes: ["unknown"] });
    await updateRecord(fixture.owner.workspace, {
      object: "people",
      recordId: "33",
      values: { [noteId]: "unknown" },
    });
    assert.deepEqual(await bookkeepingOf("33"), { events: 2, notes: ["unknown"] });
  });

  test("C4b a booking resolved committed still warns about the cells a delete dropped", async () => {
    // The update commits at the source; its booking is held up while a delete of the record
    // (applied after it, so with a higher seq) books; the booking then books without the note
    // (tombstoned), and its COMMIT goes through but the reply is lost: resolved committed, it
    // reports what it dropped, without another attempt.
    const held = new EventTarget();
    const started = once(held, "started");
    appProxy?.addRule({
      action: { kind: "delay", ms: 1500 },
      match: BOOKING,
      onFire: () => {
        held.dispatchEvent(new Event("started"));
      },
      once: true,
    });
    const update = timed(write("29", "dropped"));
    await started;
    const deleted = await deleteRecords(fixture.owner.workspace, {
      object: "people",
      recordIds: ["29"],
    });
    assert.deepEqual(deleted, { deleted: 1 });
    const attempts = countAttempts();
    appProxy?.addRule({
      action: { kind: "observe" },
      inTransaction: EVENT_INSERT,
      match: COMMIT,
      onFire: (connection) => {
        connection.client.destroy();
      },
      once: true,
    });
    const outcome = await update;
    assert.equal(outcome.error, null, String(outcome.error));
    assert.equal(attempts.attempts, 0, "resolved committed: no retry");
    assert.deepEqual(outcome.value, {
      record: { id: "29", readBack: false },
      warning: {
        attributeIds: [noteId],
        code: "VALUES_NOT_KEPT",
        message: `Saved to Fixture ${fixture.schema}, but some field values weren't kept: the record was deleted at the same time.`,
        recordIds: ["29"],
      },
    });
    assert.deepEqual(await bookkeepingOf("29"), { events: 2, notes: [] });
  });

  /** Another request's transaction: a comment per step for `recordId`, `pauseMs` between. */
  const otherTransaction = (recordId: string, pauseMs: number, fail: boolean) =>
    db.transaction(async (tx) => {
      const step = () =>
        tx.insert(recordEvent).values({
          actor: fixture.owner.workspace.actor,
          changes: [],
          clears: false,
          kind: "comment",
          objectId,
          organizationId: fixture.owner.organizationId,
          recordId,
          seq: sql`nextval('public.record_write_seq')`,
          writeId: randomUUID(),
        });
      await step();
      await sleep(pauseMs);
      await step();
      if (fail) {
        throw new Error("the other transaction fails");
      }
      return "committed";
    });

  /**
   * A transaction of ours whose connection is lost after its first statements: the driver fails
   * it at once, but its callback runs on. `meanwhile` runs while it is lost, and says whether the
   * callback then returns (the driver would send COMMIT) or throws (ROLLBACK). Resolves once the
   * callback is done and the driver has had its chance to send either.
   */
  const lostTransaction = async (
    recordId: string,
    meanwhile: () => Promise<"commit" | "rollback">,
  ) => {
    const marker = `lost-${randomBytes(4).toString("hex")}`;
    let seen: PgProxyConnection | null = null;
    appProxy?.addRule({
      action: { kind: "observe" },
      match: new RegExp(marker, "u"),
      onFire: (connection) => {
        seen = connection;
      },
      once: true,
    });
    const callback = { done: Promise.resolve<"commit" | "rollback">("commit") };
    const ours = await timed(
      db.transaction(async (tx) => {
        await tx.insert(recordEvent).values({
          actor: fixture.owner.workspace.actor,
          changes: [],
          clears: false,
          kind: "comment",
          objectId,
          organizationId: fixture.owner.organizationId,
          recordId,
          seq: sql`nextval('public.record_write_seq')`,
          writeId: randomUUID(),
        });
        await tx.execute(sql.raw(`SELECT '${marker}'`));
        lose(seen);
        callback.done = meanwhile();
        if ((await callback.done) === "rollback") {
          throw new Error("ours fails");
        }
      }),
    );
    await callback.done;
    await sleep(100);
    return ours;
  };

  test("C5 a lost transaction's COMMIT never lands in the transaction its connection runs next", async () => {
    await warmPool();
    let busy: Promise<unknown> = Promise.resolve();
    let other = timed(Promise.resolve("none"));
    const ours = await lostTransaction("stale-commit", async () => {
      await sleep(100);
      // The pool reconnects that same connection for another request's transaction, which then
      // fails: our COMMIT, due once our callback returns, must not commit its first step.
      busy = occupyNine();
      await sleep(50);
      other = timed(otherTransaction("stale-commit-other", 1200, true));
      await sleep(400);
      return "commit";
    });
    const outcome = await other;
    await busy;
    assert.match(String(ours.error), /CONNECTION_CLOSED|CONNECTION_DESTROYED/u);
    assert.match(String(outcome.error), /the other transaction fails/u);
    assert.deepEqual(await bookkeepingOf("stale-commit-other"), { events: 0, notes: [] });
    assert.deepEqual(await bookkeepingOf("stale-commit"), { events: 0, notes: [] });
  });

  test("C6 a lost transaction's ROLLBACK never lands in the transaction its connection runs next", async () => {
    await warmPool();
    let busy: Promise<unknown> = Promise.resolve();
    let other = timed(Promise.resolve("none"));
    await lostTransaction("stale-rollback", async () => {
      await sleep(100);
      busy = occupyNine();
      await sleep(50);
      // Still open when ours fails and its ROLLBACK would go out.
      other = timed(otherTransaction("stale-rollback-other", 1500, false));
      await sleep(400);
      return "rollback";
    });
    const outcome = await other;
    await busy;
    assert.equal(outcome.error, null);
    assert.equal(outcome.value, "committed");
    assert.deepEqual(await bookkeepingOf("stale-rollback-other"), { events: 2, notes: [] });
  });

  test("C7 a lost transaction's ROLLBACK never undoes another write's bookkeeping", async () => {
    // The other write's bookkeeping is slow, so it is open when our ROLLBACK would go out.
    await withAppTrigger(
      "record_event",
      fixture.owner.organizationId,
      "PERFORM pg_sleep(1);",
      async () => {
        await warmPool();
        let busy: Promise<unknown> = Promise.resolve();
        let victim = timed(Promise.resolve({}));
        await lostTransaction("stale-victim-lost", async () => {
          await sleep(100);
          busy = occupyNine();
          await sleep(50);
          // Another write books on the reconnected connection while ours fails.
          victim = timed(write("23", "victim"));
          await sleep(500);
          return "rollback";
        });
        const outcome = await victim;
        await busy;
        assert.equal(outcome.error, null, String(outcome.error));
        assert.equal(outcome.value && "warning" in outcome.value, false);
        assert.deepEqual(await bookkeepingOf("23"), { events: 1, notes: ["victim"] });
        assert.deepEqual(await bookkeepingOf("stale-victim-lost"), { events: 0, notes: [] });
      },
      { when: "NEW.record_id = '23'" },
    );
  });

  test("C13 a query sent between a connection's error and its close fails at once, never waits forever", async () => {
    // One connection, so the retry goes to the one that just broke. The socket reports the error
    // first and its close a moment later; a caller retrying from its catch handler (as bookkeeping
    // does, and as the pool's other callers may) gets the dead connection in between.
    const client = postgres(appProxy?.urlFor(appUrl ?? "") ?? "", {
      max: 1,
      onnotice: () => null,
    });
    try {
      await client.unsafe("SELECT 1");
      const marker = `cut-${randomBytes(4).toString("hex")}`;
      appProxy?.addRule({ action: { kind: "kill" }, match: new RegExp(marker, "u"), once: true });
      const retries: Promise<unknown>[] = [];
      await client.unsafe(`SELECT '${marker}'`).catch(() => {
        retries.push(client.unsafe("SELECT 1"));
      });
      const [retry] = retries;
      assert.ok(retry, "the first query was cut");
      const retried = await timed(Promise.race([retry, sleep(3000, "still waiting after 3 s")]));
      assert.equal(retried.value, null, `the retry ended with ${String(retried.value)}`);
      assert.match(String(retried.error), /CONNECTION_CLOSED/u);
      assert.ok(retried.ms < 1000, `the retry failed after ${retried.ms} ms`);
      // The connection itself recovers.
      const [row] = await client.unsafe("SELECT 2 AS two");
      assert.equal(row?.two, 2);
    } finally {
      await client.end({ timeout: 1 });
    }
  });

  test("C8 our database down for the whole budget after the source COMMIT: ids and a warning, never an error", async () => {
    downFromNextBooking(null);
    const outcome = await timed(write("24", "unrecorded"));
    try {
      assert.equal(outcome.error, null, String(outcome.error));
      assert.ok(outcome.ms >= BOOKKEEPING_BUDGET_MS - 3000, `warned after ${outcome.ms} ms`);
      assert.deepEqual(outcome.value, {
        record: { id: "24", readBack: false },
        warning: {
          attributeIds: [noteId],
          code: "RECORDING_DELAYED",
          message: `Saved to Fixture ${fixture.schema}. Its activity and field values are still being recorded: they appear once this workspace is next used, a minute from now at the earliest. The record returned here doesn't show them yet.`,
          recordIds: ["24"],
        },
      });
      assert.equal(await nameOf("24"), "unrecorded", "the source change stands");
      // The next write fails before it changes the source (C14: even past its lookups).
      const next = await timed(write("24", "never"));
      assert.ok(next.error, "the next write fails");
      assert.equal(await nameOf("24"), "unrecorded", "the next write changed nothing");
    } finally {
      appProxy?.clearRules();
    }
    assert.deepEqual(await bookkeepingOf("24"), { events: 0, notes: [] });
    const intents = await intentsOf(objectId);
    assert.equal(intents.length, 1, "its intent is kept for the sweep");
    await dropIntents(objectId);
  });

  test("C14 a write whose intent (its seq) can't be recorded in its source transaction rolls back: nothing is written anywhere", async () => {
    /** The intent a write with a source part records in its source transaction, taking its seq. */
    const SEQ = INTENT_INSERT;
    const people = await getObject(fixture.owner.workspace, "people");
    const idId = people.attributes.find((row) => row.columnName === "id")?.id ?? "";
    const unchanged = await bookkeepingOf("30");
    // Our database cuts the connection: the update fails at once.
    appProxy?.addRule({ action: { kind: "kill" }, match: SEQ, once: true });
    const cut = await timed(write("30", "never"));
    unsaved(cut, "SERVICE_UNAVAILABLE");
    assert.equal(cut.error?.message, "Couldn't save the change. Try again.");
    // Our database doesn't answer in time: the update fails at the seq's deadline.
    appProxy?.addRule({
      action: { kind: "delay", ms: SEQ_DEADLINE_MS + 1500 },
      match: SEQ,
      once: true,
    });
    const slow = await timed(write("30", "never"));
    unsaved(slow, "GATEWAY_TIMEOUT");
    assert.ok(slow.ms < SEQ_DEADLINE_MS + 1000, `failed after ${slow.ms} ms`);
    // A create and a delete roll back the same way.
    appProxy?.addRule({ action: { kind: "kill" }, match: SEQ, once: true });
    unsaved(
      await timed(
        createRecord(fixture.owner.workspace, {
          object: "people",
          values: { [idId]: 1000, [nameId]: "Never", [noteId]: "never" },
        }),
      ),
      "SERVICE_UNAVAILABLE",
    );
    appProxy?.addRule({ action: { kind: "kill" }, match: SEQ, once: true });
    unsaved(
      await timed(deleteRecords(fixture.owner.workspace, { object: "people", recordIds: ["30"] })),
      "SERVICE_UNAVAILABLE",
    );
    assert.equal(await nameOf("30"), "Person 30", "the source rolled back");
    assert.equal(await nameOf("1000"), null, "nothing was inserted");
    assert.deepEqual(await bookkeepingOf("30"), unchanged);
    assert.deepEqual(await bookkeepingOf("1000"), { events: 0, notes: [] });
    assert.deepEqual(await intentsOf(objectId), [], "no intent landed");
    // A managed source (our own database) rolls back too, and fails alike: the intent's failure
    // already says what happened, so it isn't mapped again as the source's.
    const managedPeople = await getObject(managed.workspace, "people");
    const managedName = managedPeople.attributes.find((row) => row.slug === "name")?.id;
    assert.ok(managedName);
    const { record } = await createRecord(managed.workspace, {
      object: "people",
      values: { [managedName]: "Managed" },
    });
    appProxy?.addRule({ action: { kind: "kill" }, match: SEQ, once: true });
    const managedCut = await timed(
      updateRecord(managed.workspace, {
        object: "people",
        recordId: record.id,
        values: { [managedName]: "Never", [managedNote]: "never" },
      }),
    );
    unsaved(managedCut, "SERVICE_UNAVAILABLE");
    assert.equal(managedCut.error?.message, cut.error?.message);
    const [stored] = await db.execute(
      sql`SELECT name FROM ${sql.raw(quoteIdent(managedSchemaName(managed.organizationId)))}.people WHERE id = ${record.id}::uuid`,
    );
    assert.equal(stored?.name, "Managed");
    assert.deepEqual(await bookkeepingOf(record.id, managedObjectId), { events: 1, notes: [] });
  });

  test("C14b an intent whose COMMIT's reply is lost is resolved within its deadline: committed, the write goes on; unknown, it rolls back at once", async () => {
    // Our database reachable: the intent's outcome is learned at once, and the write goes on.
    loseIntentReply();
    const saved = await timed(write("35", "resolved"));
    assert.equal(saved.error, null, String(saved.error));
    assert.equal(await nameOf("35"), "resolved");
    assert.deepEqual(await bookkeepingOf("35"), { events: 1, notes: ["resolved"] });
    assert.deepEqual(await intentsOf(objectId), []);
    // Our database refusing new connections: the outcome can't be learned by the deadline, so
    // the source write rolls back, failing as our failure (not the source's: its pool is kept),
    // and the source's locks are released with it.
    loseIntentReply(() => {
      appProxy?.addRule({ action: { kind: "kill" }, match: /database\0/u });
      setTimeout(() => {
        appProxy?.clearRules();
      }, 4000);
    });
    const rolledBack = await timed(write("36", "never"));
    const code = rolledBack.error && "code" in rolledBack.error ? rolledBack.error.code : null;
    assert.ok(
      code === "SERVICE_UNAVAILABLE" || code === "GATEWAY_TIMEOUT",
      String(rolledBack.error),
    );
    assert.ok(rolledBack.ms < SEQ_DEADLINE_MS + 1500, `failed after ${rolledBack.ms} ms`);
    assert.equal(await nameOf("36"), "Person 36", "the source rolled back");
    await sleep(4500);
    // The intent that landed is dropped by the next sweep: its source transaction aborted.
    const landed = await intentsOf(objectId);
    assert.equal(landed.length, 1);
    await intentsDueNow(objectId);
    await sweepIntents(fixture.owner.organizationId);
    assert.deepEqual(await intentsOf(objectId), []);
    assert.deepEqual(await bookkeepingOf("36"), { events: 0, notes: [] });
  });

  test("C15 a transaction of ours that isn't an attempt, orphaned behind a proxy, is ended by its idle timeout: the object's bookings land meanwhile", async () => {
    const other = await createConnectedFixture(
      (S) => `CREATE TABLE ${S}.people (id int PRIMARY KEY, name text NOT NULL);
              INSERT INTO ${S}.people VALUES (1, 'One');`,
      ["people"],
    );
    const direct = postgres(appUrl ?? "", { max: 1, onnotice: () => null });
    const ORPHAN = `FROM pg_stat_activity WHERE state LIKE 'idle in transaction%' AND query ILIKE '%delete from "object"%'`;
    const orphan = async () => {
      const rows = await direct.unsafe(`SELECT pid ${ORPHAN}`);
      return rows.length > 0;
    };
    try {
      const { object } = await getObject(other.owner.workspace, "people");
      const note = await overlayAttribute(other.owner.workspace, object.id);
      // The host dies as it sends the object's DELETE: the statement's second half (its values)
      // never arrives, and the proxy keeps the server's side open, after the row lock was taken.
      appProxy?.addRule({
        action: { kind: "killClient" },
        inTransaction: /delete from "object"/u,
        match: new RegExp(object.id, "u"),
        once: true,
      });
      await assert.rejects(deleteObject(other.owner.workspace, object.id));
      await sleep(300);
      assert.ok(await orphan(), "the orphan is idle in transaction, holding the object's row");
      // A booking of the object's records waits for the row, and lands once the orphan's idle
      // timeout ended it.
      const cells = await timed(
        setRecordCells(other.owner.workspace, {
          cells: [{ attributeId: note, recordId: "1", status: "done", value: "kept" }],
          object: "people",
        }),
      );
      assert.equal(cells.error, null, String(cells.error));
      assert.ok(cells.ms < BOOKKEEPING_BUDGET_MS, `booked after ${cells.ms} ms`);
      assert.equal(await orphan(), false);
    } finally {
      await runAll(
        async () => {
          await direct.unsafe(`SELECT pg_terminate_backend(pid) ${ORPHAN}`);
        },
        () => direct.end({ timeout: 1 }),
        () => appProxy?.releaseStuck(),
        () => removeFixture(other),
      );
    }
  });

  test("C8b our database black-holed from the first booking on: the write still resolves, ids and a warning", async () => {
    appProxy?.addRule({
      action: { kind: "observe" },
      match: BOOKING,
      onFire: () => {
        appProxy.addRule({ action: { kind: "blackhole" }, match: /[\s\S]/u });
      },
      once: true,
    });
    const outcome = await timed(write("28", "black-holed"));
    // What TCP would do in time: both ends learn the connections are gone.
    appProxy?.clearRules();
    appProxy?.releaseStuck();
    assert.equal(outcome.error, null, String(outcome.error));
    // The budget, then at most the read-back's deadline (our database doesn't answer it).
    assert.ok(
      outcome.ms < BOOKKEEPING_BUDGET_MS + READ_BACK_DEADLINE_MS + 2000,
      `resolved after ${outcome.ms} ms`,
    );
    assert.deepEqual(outcome.value, {
      record: { id: "28", readBack: false },
      warning: {
        attributeIds: [noteId],
        code: "RECORDING_DELAYED",
        message: `Saved to Fixture ${fixture.schema}. Its activity and field values are still being recorded: they appear once this workspace is next used, a minute from now at the earliest. The record returned here doesn't show them yet.`,
        recordIds: ["28"],
      },
    });
    assert.equal(await nameOf("28"), "black-holed", "the source change stands");
    await dropIntents(objectId);
  });

  test("C9 our database refusing connections for 3 s after the source COMMIT, other requests failing too: the write books", async () => {
    await warmPool();
    // The pool's connections fail again and again meanwhile: with postgres.js's own backoff, each
    // would then wait up to 20 s to reconnect.
    const outage = downFromNextBooking(3000);
    const outcome = await timed(write("25", "booked late"));
    await outage.done;
    assert.equal(outcome.error, null, String(outcome.error));
    assert.equal(outcome.value?.warning, undefined);
    // Within a second of reconnecting (`drizzle-client.ts` caps the backoff) and a retry's pause.
    assert.ok(outcome.ms >= 3000 && outcome.ms < 7000, `booked after ${outcome.ms} ms`);
    assert.deepEqual(await bookkeepingOf("25"), { events: 1, notes: ["booked late"] });
  });

  test("C16 our database refusing connections: a write fails SERVICE_UNAVAILABLE, logged as an outage (503), not as a bug", async (t) => {
    const error = t.mock.method(console, "error", () => null);
    const logged = () =>
      error.mock.calls
        .map((call) => String(call.arguments[0]))
        .filter((line) => line.startsWith("[records] "));
    // Before it opens its object: every message to our database cut, new connections included.
    appProxy?.addRule({ action: { kind: "kill" }, match: /[\s\S]/u });
    const refused = await timed(write("37", "never"));
    appProxy?.clearRules();
    unsaved(refused, "SERVICE_UNAVAILABLE");
    assert.equal(
      refused.error?.message,
      "The database isn't available right now. Try again in a moment.",
    );
    assert.deepEqual(logged(), ['[records] update of "people" failed (503)']);
    assert.equal(await nameOf("37"), "Person 37");
    // A managed object's source is our database too: its lookup cut is our outage, not a query
    // the source rejected (BAD_GATEWAY).
    error.mock.resetCalls();
    const people = await getObject(managed.workspace, "people");
    const name = people.attributes.find((row) => row.slug === "name")?.id;
    assert.ok(name);
    const { record } = await createRecord(managed.workspace, {
      object: "people",
      values: { [name]: "Managed" },
    });
    appProxy?.addRule({
      action: { kind: "kill" },
      match: new RegExp(managedSchemaName(managed.organizationId), "u"),
      once: true,
    });
    const cut = await timed(
      updateRecord(managed.workspace, {
        object: "people",
        recordId: record.id,
        values: { [name]: "Never" },
      }),
    );
    unsaved(cut, "SERVICE_UNAVAILABLE");
    assert.deepEqual(logged(), [`[records] update of "People (${managedObjectId})" failed (503)`]);
    assert.deepEqual(await bookkeepingOf(record.id, managedObjectId), { events: 1, notes: [] });
  });

  test("C17 our database refusing connections outside a record write: the API answers SERVICE_UNAVAILABLE, not a bug's 500", async () => {
    const client = routerClientFor(
      { kind: "session", session: fakeSession({ userId: managed.userId }) },
      new Headers({ [WORKSPACE_HEADER]: managed.slug }),
    );
    appProxy?.addRule({ action: { kind: "kill" }, match: /[\s\S]/u });
    try {
      await assert.rejects(client.objects.list({}), {
        code: "SERVICE_UNAVAILABLE",
        message: "The database isn't available right now. Try again in a moment.",
      });
    } finally {
      appProxy?.clearRules();
    }
  });

  test("C10 a stalled reply: the orphan's locks free within about 7 s, and the retry books", async () => {
    const tenant = await createTestWorkspace("Stalled");
    try {
      await bootstrapTestWorkspace(tenant.organizationId);
      const people = await getObject(tenant.workspace, "people");
      const note = await overlayAttribute(tenant.workspace, people.object.id);
      const table = `${quoteIdent(managedSchemaName(tenant.organizationId))}.people`;
      const direct = postgres(appUrl ?? "", { max: 1, onnotice: () => null });
      try {
        const inserted = await direct.unsafe(
          `INSERT INTO ${table} (name) SELECT 'Big ' || i FROM generate_series(1, 70) AS i RETURNING id::text AS id`,
        );
        const ids = inserted.map((row) => String(row.id));
        // Large stored cells (56 MB): the attempt's read of them outgrows the socket buffers.
        // Their seq is a real one, so the update below is ordered after them on a new database.
        await direct.unsafe(
          `INSERT INTO record_value (organization_id, object_id, attribute_id, record_id, value, status, value_seq, status_seq)
           SELECT $1, $2::uuid, $3::uuid, id, to_jsonb(repeat('x', 800000)), 'done', written.seq, written.seq
           FROM jsonb_array_elements_text($4::text::jsonb) AS id,
             (SELECT nextval('public.record_write_seq') AS seq) AS written`,
          [tenant.organizationId, people.object.id, note, JSON.stringify(ids)],
        );
        let stalledAt = 0;
        // postgres.js sends a statement with parameters in two steps (its text first, to learn
        // the parameters' types; then the values and Execute): the reply stalls from the second.
        appProxy?.addRule({
          action: { kind: "observe" },
          inTransaction: ATTEMPT,
          match: CELL_READ,
          onFire: () => {
            appProxy.addRule({
              action: { kind: "stall" },
              inTransaction: CELL_READ,
              match: /[\s\S]/u,
              onFire: () => {
                stalledAt = Date.now();
              },
              once: true,
            });
          },
          once: true,
        });
        const outcome = timed(
          updateRecords(tenant.workspace, {
            object: "people",
            updates: ids.map((recordId) => ({ recordId, values: { [note]: "small" } })),
          }),
        );
        await until(() => stalledAt > 0, "the attempt's reply stalled", BOOKKEEPING_BUDGET_MS);
        // Found by what it's doing, in this database: other suites' backends block writing replies
        // too, and a client port can't name it, because Docker's port mapping hides the proxy's.
        let orphan = 0;
        await until(
          async () => {
            const [row] = await direct.unsafe(
              `SELECT pid FROM pg_stat_activity
               WHERE datname = current_database()
                 AND wait_event = 'ClientWrite'
                 AND query LIKE '%record_value%'`,
            );
            orphan = row ? Number(row.pid) : 0;
            return orphan > 0;
          },
          "a backend blocked writing its reply",
          BOOKKEEPING_BUDGET_MS,
        );
        await until(
          async () => {
            const rows = await direct.unsafe(`SELECT 1 FROM pg_stat_activity WHERE pid = $1`, [
              orphan,
            ]);
            return rows.length === 0;
          },
          "the orphan was ended",
          BOOKKEEPING_BUDGET_MS,
        );
        const lived = Date.now() - stalledAt;
        assert.ok(lived < 8000, `the orphan lived ${lived} ms after the stall`);
        const result = await outcome;
        assert.equal(result.error, null, String(result.error));
        assert.equal(result.value?.warning, undefined);
        const [booked] = await direct.unsafe(
          `SELECT count(*)::int AS n FROM record_value WHERE attribute_id = $1 AND value = '"small"'`,
          [note],
        );
        assert.equal(booked?.n, ids.length);
      } finally {
        await direct.end({ timeout: 1 });
      }
    } finally {
      appProxy?.releaseStuck();
      await removeWorkspace(tenant);
    }
  });

  test("C11 a black-holed attempt is abandoned at its deadline and another books within the budget", async () => {
    const tenant = await createTestWorkspace("Black hole");
    try {
      await bootstrapTestWorkspace(tenant.organizationId);
      const people = await getObject(tenant.workspace, "people");
      const note = await overlayAttribute(tenant.workspace, people.object.id);
      const name = people.attributes.find((row) => row.slug === "name")?.id ?? "";
      const created = await createRecord(tenant.workspace, {
        object: "people",
        values: { [name]: "Holed" },
      });
      const recordId = created.record.id;
      appProxy?.addRule({
        action: { kind: "blackhole" },
        inTransaction: ATTEMPT,
        match: CELL_UPSERT,
        once: true,
      });
      const outcome = await timed(
        updateRecord(tenant.workspace, {
          object: "people",
          recordId,
          values: { [note]: "through" },
        }),
      );
      assert.equal(outcome.error, null, String(outcome.error));
      assert.equal(outcome.value?.warning, undefined);
      assert.ok(outcome.ms >= 5000 && outcome.ms < 10_000, `booked after ${outcome.ms} ms`);
      assert.deepEqual(await bookkeepingOf(recordId, people.object.id), {
        events: 2,
        notes: ["through"],
      });
    } finally {
      appProxy?.releaseStuck();
      await removeWorkspace(tenant);
    }
  });

  test("C12 a late COMMIT whose reply is lost is ended before it lands, then the retry books once (REPEATABLE READ default)", async () => {
    const [row] = await db.execute(sql`SHOW default_transaction_isolation`);
    assert.equal(row?.default_transaction_isolation, "repeatable read");
    const attempts = countAttempts();
    // The first attempt's COMMIT reaches the server a second late; we lose its reply at once. The
    // resolution ends its session first (so it never commits late) and reads it aborted; the
    // retry, in read committed whatever the default, books.
    appProxy?.addRule({
      action: { kind: "delay", ms: 1000 },
      inTransaction: EVENT_INSERT,
      match: COMMIT,
      onFire: (connection) => {
        connection.client.destroy();
      },
      once: true,
    });
    const outcome = await timed(write("26", "orphaned"));
    assert.equal(outcome.error, null, String(outcome.error));
    assert.equal(outcome.value?.warning, undefined);
    assert.equal(attempts.attempts, 2, "resolved aborted, then retried");
    assert.deepEqual(await bookkeepingOf("26"), { events: 1, notes: ["orphaned"] });
  });

  // Managed-source writes share our database, so they break with it too.
  test("A4 an attempt opens, after the statement every transaction of ours opens with, with a parameterless statement arming its timeouts", async () => {
    const opened: string[][] = [];
    appProxy?.addRule({
      action: { kind: "observe" },
      match: ATTEMPT,
      onFire: (connection) => {
        // What the connection sent since its last transaction ended, statements outside one
        // included: the transaction starts at its BEGIN.
        const text = connection.transaction;
        const statementAt = (start: number) => text.slice(start, text.indexOf("\0", start));
        const attempt = text.lastIndexOf("SELECT ", text.search(ATTEMPT));
        const begun = text.toLowerCase().lastIndexOf("begin", attempt);
        opened.push([statementAt(text.indexOf("SELECT ", begun)), statementAt(attempt)]);
      },
    });
    await write("45", "armed");
    assert.ok(opened.length >= 2, "the intent's attempt and the booking's");
    for (const [transaction, attempt = ""] of opened) {
      assert.equal(transaction, TRANSACTION_SETTINGS, "the transaction's first statement");
      assert.doesNotMatch(attempt, /\$\d/u, "no parameters");
      for (const setting of ["statement_timeout", "idle_in_transaction_session_timeout"]) {
        assert.ok(attempt.includes(`set_config('${setting}'`), `${setting} in ${attempt}`);
      }
    }
  });

  test("I2 the largest plan books through a slow path to our database; a larger one is refused before it is written", async () => {
    const wide = await getObject(fixture.owner.workspace, "wide");
    const columns = ["a", "b", "c"].map(
      (column) => wide.attributes.find((row) => row.columnName === column)?.id ?? "",
    );
    const overlay: string[] = [];
    for (let index = 0; index < 20; index += 1) {
      const { attribute } = await createAttribute(fixture.owner.workspace, {
        config: {},
        label: `Field ${index}`,
        object: wide.object.id,
        type: "text",
      });
      overlay.push(attribute.id);
    }
    /** Every record's 3 columns and 20 overlay fields, each value `size` characters. */
    const updates = (size: number, tag: string) =>
      Array.from({ length: 500 }, (_, index) => ({
        recordId: String(index + 1),
        values: Object.fromEntries(
          [...columns, ...overlay].map((attributeId) => [
            attributeId,
            `${tag} ${index} `.padEnd(size, "x"),
          ]),
        ),
      }));
    // Every message to our database 20 ms late.
    appProxy?.addRule({ action: { kind: "delay", ms: 20 }, match: /[\s\S]/u });
    const largest = await timed(
      updateRecords(fixture.owner.workspace, { object: "wide", updates: updates(100, "big") }),
    );
    appProxy?.clearRules();
    assert.equal(largest.error, null, String(largest.error));
    assert.equal(largest.value?.warning, undefined);
    const [booked] = await db.execute(
      sql`SELECT count(*)::int AS n FROM record_event WHERE object_id = ${wide.object.id}`,
    );
    assert.equal(booked?.n, 500);
    // Values long enough to make the plan larger than an intent may be.
    const tooLarge = await timed(
      updateRecords(fixture.owner.workspace, {
        object: "wide",
        updates: updates(Math.ceil(INTENT_MAX_BYTES / 500 / 23), "huge"),
      }),
    );
    unsaved(tooLarge, "BAD_REQUEST");
    const [row] = await fixture.customer.unsafe(`SELECT a FROM ${fixture.S}.wide WHERE id = 1`);
    assert.match(String(row?.a), /^big 0 x+$/u, "the source row is unchanged");
  });

  test("G4b a prove holding the key while its seq is slow: a delete waits for it, then books first; the prove's write lists nothing", async () => {
    const recordId = "40";
    await write(recordId, "before");
    const hold = await createSwitch(true);
    try {
      await withAppTrigger(
        "record_value",
        fixture.owner.organizationId,
        `IF NEW.value = '"late"'::jsonb AND ${hold.on} THEN ${REFUSE} END IF;`,
        async () => {
          // The prove's seq reaches our database late: the prove holds the object's key shared
          // meanwhile.
          const seqHeld = Promise.withResolvers<null>();
          appProxy?.addRule({
            action: { kind: "delay", ms: 800 },
            match: /nextval\('public\.record_write_seq'\)::text/u,
            onFire: () => seqHeld.resolve(null),
            once: true,
          });
          const update = timed(
            updateRecord(fixture.owner.workspace, {
              object: "people",
              recordId,
              values: { [noteId]: "late" },
            }),
          );
          await seqHeld.promise;
          const deleted = await timed(
            deleteRecords(fixture.owner.workspace, { object: "people", recordIds: [recordId] }),
          );
          assert.deepEqual(deleted.value, { deleted: 1 }, String(deleted.error));
          // Started as the seq was held: the delete waited out most of its 800 ms.
          assert.ok(deleted.ms >= 600, `the delete waited for the prove (${deleted.ms} ms)`);
          await hold.set(false);
          unsaved(await update, "NOT_FOUND");
        },
      );
    } finally {
      await hold.drop();
    }
    const events = await db
      .select({ kind: recordEvent.kind })
      .from(recordEvent)
      .where(and(eq(recordEvent.objectId, objectId), eq(recordEvent.recordId, recordId)))
      .orderBy(recordEvent.seq);
    assert.deepEqual(
      events.map((event) => event.kind),
      ["updated", "deleted"],
    );
    assert.deepEqual(await bookkeepingOf(recordId), { events: 2, notes: [] });
  });

  test("a managed write whose attempt loses its connection books on a retry", async () => {
    const people = await getObject(managed.workspace, "people");
    const name = people.attributes.find((row) => row.slug === "name")?.id ?? "";
    const { record } = await createRecord(managed.workspace, {
      object: "people",
      values: { [name]: "Managed" },
    });
    appProxy?.addRule({
      action: { kind: "kill" },
      inTransaction: ATTEMPT,
      match: CELL_UPSERT,
      once: true,
    });
    const outcome = await updateRecord(managed.workspace, {
      object: "people",
      recordId: record.id,
      values: { [managedNote]: "kept", [name]: "Managed!" },
    });
    assert.equal(outcome.warning, undefined);
    assert.deepEqual(await bookkeepingOf(record.id, managedObjectId), {
      events: 2,
      notes: ["kept"],
    });
  });
});
