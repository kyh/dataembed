// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { after, afterEach, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import postgres from "postgres";

import type { PgProxyConnection } from "../testing/pg-proxy";
import { startPgProxy, targetOf } from "../testing/pg-proxy";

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
const { closeTestPools, createTestWorkspace } = await import("../testing/workspace-fixture");
const { createAttribute } = await import("./attributes");
const { ensureWorkspace } = await import("./bootstrap");
const { BOOKKEEPING_BUDGET_MS, NEXT_SEQ, SEQ_DEADLINE_MS } = await import("./bookkeeping");
const { getObject } = await import("./objects");
const { createRecord, deleteRecords, READ_BACK_DEADLINE_MS, updateRecord, updateRecords } =
  await import("./records");
const { managedSchemaName } = await import("../datasource/managed/schema-manager");
const { quoteIdent } = await import("../datasource/postgres/sql");

type ConnectedFixture = Awaited<ReturnType<typeof createConnectedFixture>>;
type TestWorkspace = Awaited<ReturnType<typeof createTestWorkspace>>;
type WorkspaceContext = TestWorkspace["workspace"];

/** Statements of a bookkeeping attempt: its first (the settings) and those after it. */
const ATTEMPT = /tcp_user_timeout/u;
const EVENT_INSERT = /insert into "record_event"/u;
const CELL_UPSERT = /insert into "record_value"/u;
const CELL_READ = /from "record_value" where/u;
/** A COMMIT (as a word: "read committed" and values like "committed" don't count). */
const COMMIT = /\bcommit\b/iu;

interface Timed<T> {
  error: Error | null;
  ms: number;
  value: T | null;
}

/** How long `work` took, and how it ended (never rejects). */
const timed = async <T>(work: Promise<T>): Promise<Timed<T>> => {
  const started = Date.now();
  try {
    const value = await work;
    return { error: null, ms: Date.now() - started, value };
  } catch (error) {
    return {
      error: error instanceof Error ? error : new Error(String(error)),
      ms: Date.now() - started,
      value: null,
    };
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

/** Counts the bookkeeping attempts that start while it is on (each sends `ATTEMPT` once). */
const countAttempts = () => {
  const counter = { attempts: 0 };
  appProxy?.addRule({
    action: { kind: "observe" },
    match: ATTEMPT,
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

/** Opens all ten connections of the app pool, so a lost one is reconnected, not a new one. */
const warmPool = () =>
  Promise.all(Array.from({ length: 10 }, () => db.execute(sql`SELECT pg_sleep(0.2)`)));

/** A plugin (overlay) attribute on `object`: its values live in our database only. */
const aiAttribute = async (workspace: WorkspaceContext, object: string) => {
  const { attribute } = await createAttribute(workspace, {
    config: { plugin: { prompt: "Note?" } },
    label: "Note",
    objectId: object,
    type: "ai-enrich/ai",
  });
  return attribute.id;
};

/** Other requests during an outage: ten queries of the app pool at a time, until it is over. */
const failingRequests = async (outage: { over: boolean }) => {
  while (!outage.over) {
    await Promise.allSettled(Array.from({ length: 10 }, () => db.execute(sql`SELECT 1`)));
  }
};

/**
 * Makes our database unreachable (every message cut) from the next bookkeeping attempt on, so
 * after the source COMMIT: for good, or for `forMs` while other requests keep failing too, as in
 * a restart. `done` settles once those have stopped.
 */
const downFromNextAttempt = (forMs: number | null) => {
  const outage = { done: Promise.resolve(), over: false };
  appProxy?.addRule({
    action: { kind: "observe" },
    match: ATTEMPT,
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
              INSERT INTO ${S}.people SELECT i, 'Person ' || i FROM generate_series(1, 50) AS i;`,
      ["people"],
    );
    const people = await getObject(fixture.owner.workspace, "people");
    objectId = people.object.id;
    nameId = people.attributes.find((row) => row.columnName === "name")?.id ?? "";
    noteId = await aiAttribute(fixture.owner.workspace, objectId);
    managed = await createTestWorkspace("Broken connections");
    await ensureWorkspace(managed.organizationId);
    const managedPeople = await getObject(managed.workspace, "people");
    managedObjectId = managedPeople.object.id;
    managedNote = await aiAttribute(managed.workspace, managedObjectId);
  });

  afterEach(() => {
    appProxy?.clearRules();
  });

  after(async () => {
    appProxy?.clearRules();
    appProxy?.releaseStuck();
    try {
      await managed.remove();
      await fixture.remove();
    } finally {
      await closeTestPools();
      await appProxy?.close();
    }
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

  test("C1 a connection cut on an attempt's first statement is retried, and the pool keeps every connection", async () => {
    const uncaught = await catchingUncaught(async () => {
      for (let index = 0; index < 12; index += 1) {
        appProxy?.addRule({ action: { kind: "kill" }, match: ATTEMPT, once: true });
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

  test("C4 a COMMIT that went through before the connection broke is found by the next attempt", async () => {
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
    assert.equal(attempts.attempts, 2, "the second attempt found the first one's events");
    assert.deepEqual(await bookkeepingOf("22"), { events: 1, notes: ["committed"] });
  });

  test("C4b a retry that finds the write booked still warns about the cells a delete dropped", async () => {
    // The update commits at the source; its first attempt is held up while a delete of the record
    // (applied after it, so with a higher seq) books; the attempt then books without the note
    // (tombstoned), and its COMMIT goes through but the reply is lost. The next attempt finds the
    // write booked.
    const held = new EventTarget();
    const started = once(held, "started");
    appProxy?.addRule({
      action: { kind: "delay", ms: 1500 },
      match: ATTEMPT,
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
    assert.equal(attempts.attempts, 1, "the retry found the first attempt's events");
    assert.deepEqual(outcome.value, {
      record: { cells: {}, id: "29", values: {} },
      warning: {
        attributeIds: [noteId],
        code: "NOT_RECORDED",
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
          kind: "comment",
          objectId,
          organizationId: fixture.owner.organizationId,
          recordId,
          seq: NEXT_SEQ,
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
          kind: "comment",
          objectId,
          organizationId: fixture.owner.organizationId,
          recordId,
          seq: NEXT_SEQ,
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
    const slow = `bk_slow_${randomBytes(4).toString("hex")}`;
    const direct = postgres(appUrl ?? "", { max: 1, onnotice: () => null });
    await direct.unsafe(
      `CREATE FUNCTION public.${slow}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(1); RETURN NEW; END $$;
       CREATE TRIGGER ${slow} BEFORE INSERT ON record_event FOR EACH ROW
         WHEN (NEW.organization_id = '${fixture.owner.organizationId}' AND NEW.record_id = '23')
         EXECUTE FUNCTION public.${slow}();`,
    );
    try {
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
    } finally {
      await direct.unsafe(
        `DROP TRIGGER IF EXISTS ${slow} ON record_event; DROP FUNCTION IF EXISTS public.${slow}();`,
      );
      await direct.end({ timeout: 1 });
    }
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
    downFromNextAttempt(null);
    const outcome = await timed(write("24", "unrecorded"));
    try {
      assert.equal(outcome.error, null, String(outcome.error));
      assert.ok(outcome.ms >= BOOKKEEPING_BUDGET_MS - 3000, `warned after ${outcome.ms} ms`);
      assert.deepEqual(outcome.value, {
        record: { cells: {}, id: "24", values: {} },
        warning: {
          attributeIds: [noteId],
          code: "NOT_RECORDED",
          message: `Saved to Fixture ${fixture.schema}, but its activity and field values weren't recorded.`,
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
  });

  test("C14 a write whose seq can't be taken in its source transaction rolls back: nothing is written anywhere", async () => {
    /** The `nextval` a write with a source part runs in its source transaction (autocommit). */
    const SEQ = /nextval\('public\.record_write_seq'\)/u;
    const people = await getObject(fixture.owner.workspace, "people");
    const idId = people.attributes.find((row) => row.columnName === "id")?.id ?? "";
    const unchanged = await bookkeepingOf("30");
    // Our database cuts the connection: the update fails at once.
    appProxy?.addRule({ action: { kind: "kill" }, match: SEQ, once: true });
    unsaved(await timed(write("30", "never")), "SERVICE_UNAVAILABLE");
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
    // A managed source (our own database) rolls back too.
    const managedPeople = await getObject(managed.workspace, "people");
    const managedName = managedPeople.attributes.find((row) => row.slug === "name")?.id;
    assert.ok(managedName);
    const { record } = await createRecord(managed.workspace, {
      object: "people",
      values: { [managedName]: "Managed" },
    });
    appProxy?.addRule({ action: { kind: "kill" }, match: SEQ, once: true });
    unsaved(
      await timed(
        updateRecord(managed.workspace, {
          object: "people",
          recordId: record.id,
          values: { [managedName]: "Never", [managedNote]: "never" },
        }),
      ),
      "SERVICE_UNAVAILABLE",
    );
    const [stored] = await db.execute(
      sql`SELECT name FROM ${sql.raw(quoteIdent(managedSchemaName(managed.organizationId)))}.people WHERE id = ${record.id}::uuid`,
    );
    assert.equal(stored?.name, "Managed");
    assert.deepEqual(await bookkeepingOf(record.id, managedObjectId), { events: 1, notes: [] });
  });

  test("C8b our database black-holed from the first attempt on: the write still resolves, ids and a warning", async () => {
    appProxy?.addRule({
      action: { kind: "observe" },
      match: ATTEMPT,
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
      record: { cells: {}, id: "28", values: {} },
      warning: {
        attributeIds: [noteId],
        code: "NOT_RECORDED",
        message: `Saved to Fixture ${fixture.schema}, but its activity and field values weren't recorded.`,
        recordIds: ["28"],
      },
    });
    assert.equal(await nameOf("28"), "black-holed", "the source change stands");
  });

  test("C9 our database refusing connections for 3 s after the source COMMIT, other requests failing too: the write books", async () => {
    await warmPool();
    // The pool's connections fail again and again meanwhile: with postgres.js's own backoff, each
    // would then wait up to 20 s to reconnect.
    const outage = downFromNextAttempt(3000);
    const outcome = await timed(write("25", "booked late"));
    await outage.done;
    assert.equal(outcome.error, null, String(outcome.error));
    assert.equal(outcome.value?.warning, undefined);
    // Within a second of reconnecting (`drizzle-client.ts` caps the backoff) and a retry's pause.
    assert.ok(outcome.ms >= 3000 && outcome.ms < 7000, `booked after ${outcome.ms} ms`);
    assert.deepEqual(await bookkeepingOf("25"), { events: 1, notes: ["booked late"] });
  });

  test("C10 a stalled reply: the orphan's locks free within about 7 s, and the retry books", async () => {
    const tenant = await createTestWorkspace("Stalled");
    try {
      await ensureWorkspace(tenant.organizationId);
      const people = await getObject(tenant.workspace, "people");
      const note = await aiAttribute(tenant.workspace, people.object.id);
      const table = `${quoteIdent(managedSchemaName(tenant.organizationId))}.people`;
      const direct = postgres(appUrl ?? "", { max: 1, onnotice: () => null });
      try {
        const inserted = await direct.unsafe(
          `INSERT INTO ${table} (name) SELECT 'Big ' || i FROM generate_series(1, 70) AS i RETURNING id::text AS id`,
        );
        const ids = inserted.map((row) => String(row.id));
        // Large stored cells (56 MB): the attempt's read of them outgrows the socket buffers.
        await direct.unsafe(
          `INSERT INTO record_value (organization_id, object_id, attribute_id, record_id, value, status, write_seq)
           SELECT $1, $2::uuid, $3::uuid, id, to_jsonb(repeat('x', 800000)), 'done', 0
           FROM jsonb_array_elements_text($4::text::jsonb) AS id`,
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
        // The stalled backend holds the object's key; find it, and time how long it lives.
        let orphan: number | null = null;
        for (let wait = 0; wait < 50 && orphan === null; wait += 1) {
          await sleep(100);
          const [row] = await direct.unsafe(
            `SELECT pid FROM pg_stat_activity WHERE wait_event = 'ClientWrite' AND query LIKE '%record_value%'`,
          );
          orphan = row ? Number(row.pid) : null;
        }
        assert.ok(orphan, "a backend blocked writing its reply");
        for (let wait = 0; wait < 120; wait += 1) {
          const rows = await direct.unsafe(`SELECT 1 FROM pg_stat_activity WHERE pid = $1`, [
            orphan,
          ]);
          if (rows.length === 0) {
            break;
          }
          await sleep(100);
        }
        const lived = Date.now() - stalledAt;
        assert.ok(lived < 8000, `the orphan lived ${lived} ms after the stall`);
        const result = await outcome;
        assert.equal(result.error, null, String(result.error));
        assert.equal(result.value?.warning, undefined);
        assert.ok(result.ms < BOOKKEEPING_BUDGET_MS, `booked after ${result.ms} ms`);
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
      await tenant.remove();
    }
  });

  test("C11 a black-holed attempt is abandoned at its deadline and another books within the budget", async () => {
    const tenant = await createTestWorkspace("Black hole");
    try {
      await ensureWorkspace(tenant.organizationId);
      const people = await getObject(tenant.workspace, "people");
      const note = await aiAttribute(tenant.workspace, people.object.id);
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
      await tenant.remove();
    }
  });

  test("C12 with a REPEATABLE READ default, an attempt still sees an orphan that committed while it waited", async () => {
    const [row] = await db.execute(sql`SHOW default_transaction_isolation`);
    assert.equal(row?.default_transaction_isolation, "repeatable read");
    const attempts = countAttempts();
    // The first attempt's COMMIT reaches the server a second late; we lose its reply at once.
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
    assert.equal(attempts.attempts, 2, "the second attempt found the first one's events");
    assert.deepEqual(await bookkeepingOf("26"), { events: 1, notes: ["orphaned"] });
  });

  // Managed-source writes share our database, so they break with it too.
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
