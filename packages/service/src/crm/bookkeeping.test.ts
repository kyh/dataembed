// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, afterEach, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { and, asc, eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { attribute, crmObject, recordEvent, recordValue } from "@repo/db/drizzle-schema";
import { organization } from "@repo/db/drizzle-schema-auth";
import postgres from "postgres";
import { z } from "zod";

import { managedSchemaName } from "../datasource/managed/schema-manager";
import { getManagedPool } from "../datasource/pool-cache";
import { quoteIdent } from "../datasource/postgres/sql";
import { onWorkspaceEvent } from "../plugins/events";
import type { ConnectedFixture } from "../testing/connected-source";
import {
  connectedSuiteSkip,
  createConnectedFixture,
  customerDatabaseUrl,
} from "../testing/connected-source";
import { REFUSE, REFUSE_FOR_GOOD, withAppTrigger } from "../testing/app-trigger";
import type { PgProxy } from "../testing/pg-proxy";
import { startPgProxy, targetOf } from "../testing/pg-proxy";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { createAttribute } from "./attributes";
import { ensureWorkspace } from "./bootstrap";
import { BOOKKEEPING_BUDGET_MS, isRetryable, NEXT_SEQ, runBookkeeping } from "./bookkeeping";
import { updatedPlan } from "./bookkeeping-plan";
import { createObject, deleteObject, getObject, updateObject } from "./objects";
import {
  commentOnRecord,
  createRecord,
  deleteRecords,
  getRecords,
  listRecordEvents,
  setRecordCells,
  updateRecord,
  updateRecords,
} from "./records";
import { getWorkspaceSummary } from "./workspace";

/**
 * Record writes and their bookkeeping (`bookkeeping.ts`), through the record service, against
 * real Postgres: our database (the test database) and a customer's (TEST_DATASOURCE_URL) behind
 * a proxy that delays or cuts what passes. Faults in our database come from triggers on
 * `record_event` / `record_value` (limited to one workspace: other suites share the tables),
 * which refuse, sleep or wait; orders come from switches the test flips, or from booking plans
 * directly in a chosen order. The numbers (B1…) are the test plan's.
 */

/** A COMMIT (as a word: "read committed" doesn't count). */
const COMMIT = /\bcommit\b/iu;

/** B28's bulk writes use records from this id on: no other test touches them. */
const BULK_IDS_FROM = 301;

/** A pool on our database, for setup and ground truth. */
const app = () => getManagedPool();

const hex = () => randomBytes(4).toString("hex");

/** Matches an error with this code (an ORPCError's). */
const hasCode = (code: string) => (error: Error) => "code" in error && error.code === code;

/** A sequence for a trigger to count with (`nextval` isn't rolled back): `once` fires once. */
const createCounter = async () => {
  const name = `public.${quoteIdent(`bk_count_${hex()}`)}`;
  await app().unsafe(`CREATE SEQUENCE ${name}`);
  return {
    /** How many times `nextval` ran. */
    count: async () => {
      const [row] = await app().unsafe(
        `SELECT CASE WHEN is_called THEN last_value ELSE 0 END AS n FROM ${name}`,
      );
      return Number(row?.n);
    },
    drop: () => app().unsafe(`DROP SEQUENCE IF EXISTS ${name}`),
    /** True the first time it is evaluated, in SQL. */
    first: `nextval('${name}') = 1`,
  };
};

/** A switch a trigger reads (`switch.on`, in SQL), flipped from the test. */
const createSwitch = async (on: boolean) => {
  const name = `public.${quoteIdent(`bk_switch_${hex()}`)}`;
  await app().unsafe(
    `CREATE TABLE ${name} (on_ boolean NOT NULL); INSERT INTO ${name} VALUES (${on})`,
  );
  return {
    drop: () => app().unsafe(`DROP TABLE IF EXISTS ${name}`),
    on: `(SELECT on_ FROM ${name})`,
    set: (value: boolean) => app().unsafe(`UPDATE ${name} SET on_ = ${value}`),
  };
};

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

/** Waits until `check` holds (polling), or fails with `what`. */
const until = async (check: () => Promise<boolean>, what: string) => {
  for (let wait = 0; wait < 250; wait += 1) {
    if (await check()) {
      return;
    }
    await sleep(20);
  }
  assert.fail(`never: ${what}`);
};

/** The details bookkeeping logs with a failure: the write's id and `seq` (null without a source part). */
const loggedDetails = z.object({ seq: z.number().nullable(), writeId: z.uuid() });

/** What `console.error` was called with while `work` ran. */
const capturingErrors = async <T>(work: () => Promise<T>) => {
  const logged: string[] = [];
  const details: z.infer<typeof loggedDetails>[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => {
    logged.push(String(args[0]));
    const parsed = loggedDetails.safeParse(args[1]);
    if (parsed.success) {
      details.push(parsed.data);
    }
  };
  try {
    return { details, logged, value: await work() };
  } finally {
    console.error = original;
  }
};

/** A record's events, in timeline order. */
const eventsOf = (objectId: string, recordId: string) =>
  db
    .select({
      changes: recordEvent.changes,
      createdAt: recordEvent.createdAt,
      kind: recordEvent.kind,
      seq: recordEvent.seq,
      writeId: recordEvent.writeId,
    })
    .from(recordEvent)
    .where(and(eq(recordEvent.objectId, objectId), eq(recordEvent.recordId, recordId)))
    .orderBy(asc(recordEvent.seq));

/** A record's overlay cells. */
const cellsOf = (objectId: string, recordId: string) =>
  db
    .select({
      attributeId: recordValue.attributeId,
      status: recordValue.status,
      value: recordValue.value,
      writeSeq: recordValue.writeSeq,
    })
    .from(recordValue)
    .where(and(eq(recordValue.objectId, objectId), eq(recordValue.recordId, recordId)))
    .orderBy(asc(recordValue.attributeId));

/** A record's overlay cell values, by attribute. */
const valuesOf = async (objectId: string, recordId: string) => {
  const cells = await cellsOf(objectId, recordId);
  return cells.map((cell) => cell.value);
};

/** A record's event kinds, in timeline order. */
const kindsOf = async (objectId: string, recordId: string) => {
  const events = await eventsOf(objectId, recordId);
  return events.map((event) => event.kind);
};

/** One object a test writes to: its workspace, attributes and source table. */
interface Target {
  kind: "managed" | "connected";
  nameId: string;
  noteId: string;
  objectId: string;
  organizationId: string;
  /** The object's slug. */
  slug: string;
  /** Runs SQL on the source (setup and ground truth). */
  source: (text: string, params?: (string | number)[]) => Promise<postgres.Row[]>;
  sourceName: string;
  /** The source table, quoted. */
  table: string;
  workspace: WorkspaceContext;
}

/** The name a record has in the source. */
const nameIn = async (target: Target, recordId: string) => {
  const [row] = await target.source(`SELECT name FROM ${target.table} WHERE id::text = $1`, [
    recordId,
  ]);
  return row ? String(row.name) : null;
};

/** A new record of `target` (through the record service): its id. */
const newRecord = async (target: Target, name: string, note?: string) => {
  const values =
    note === undefined
      ? { [target.nameId]: name }
      : { [target.nameId]: name, [target.noteId]: note };
  const { record } = await createRecord(target.workspace, { object: target.slug, values });
  return record.id;
};

const warningOf = (message: string, recordIds: string[], attributeIds: string[]) => ({
  attributeIds,
  code: "NOT_RECORDED",
  message,
  recordIds,
});

const savedWithout = (target: Target, recordIds: string[], attributeIds: string[]) =>
  warningOf(
    attributeIds.length > 0
      ? `Saved to ${target.sourceName}, but its activity and field values weren't recorded.`
      : `Saved to ${target.sourceName}, but its activity wasn't recorded.`,
    recordIds,
    attributeIds,
  );

const deletedWithout = (target: Target, recordIds: string[]) =>
  warningOf(
    `Deleted from ${target.sourceName}, but the deletion wasn't recorded in its activity. Its field values may come back if the id is used again.`,
    recordIds,
    [],
  );

/** An overlay attribute (an AI one: overlay on managed objects too). */
const noteAttribute = async (workspace: WorkspaceContext, objectId: string, label = "Note") => {
  const created = await createAttribute(workspace, {
    config: { plugin: { prompt: `${label}?` } },
    label,
    objectId,
    type: "ai-enrich/ai",
  });
  assert.equal(created.attribute.storage, "overlay");
  return created.attribute.id;
};

/** Updates a record while another session holds its note's row lock for `holdMs`. */
const behindALock = async (target: Target, holdMs: number) => {
  const recordId = await newRecord(target, "Locked", "before");
  // A session of its own: the managed pool (4 connections) also runs managed sources' writes.
  const holder = postgres(process.env.TEST_POSTGRES_URL ?? "", { max: 1, onnotice: () => null });
  try {
    await holder.unsafe("BEGIN");
    await holder.unsafe(
      "SELECT 1 FROM record_value WHERE attribute_id = $1 AND record_id = $2 FOR UPDATE",
      [target.noteId, recordId],
    );
    const write = timed(
      updateRecord(target.workspace, {
        object: target.slug,
        recordId,
        values: { [target.nameId]: "Unlocked", [target.noteId]: "after" },
      }),
    );
    await sleep(400);
    const committedEarly = await nameIn(target, recordId);
    await sleep(holdMs - 400);
    await holder.unsafe("COMMIT");
    return { committedEarly, outcome: await write, recordId };
  } finally {
    await holder.end({ timeout: 1 });
  }
};

const CONNECTED_FIXTURE = (S: string) => `
CREATE TABLE ${S}.people (
  id int GENERATED BY DEFAULT AS IDENTITY (START WITH 1000) PRIMARY KEY,
  name text NOT NULL
);
INSERT INTO ${S}.people (id, name) SELECT i, 'Person ' || i FROM generate_series(1, 900) AS i;
CREATE TABLE ${S}.contacts (
  id int GENERATED BY DEFAULT AS IDENTITY (START WITH 100) PRIMARY KEY,
  name text NOT NULL,
  email text,
  manager_id int,
  CONSTRAINT contacts_email_key UNIQUE (email) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT contacts_manager_fkey FOREIGN KEY (manager_id) REFERENCES ${S}.contacts (id)
    DEFERRABLE INITIALLY DEFERRED
);
INSERT INTO ${S}.contacts VALUES
  (1, 'Ann', 'ann@x.io', NULL), (2, 'Bob', 'bob@x.io', 1), (3, 'Cy', 'cy@x.io', NULL);
CREATE TABLE ${S}.docs (id int PRIMARY KEY, body json);
INSERT INTO ${S}.docs VALUES (1, '{"a": "x\\u0000y"}');
CREATE TABLE ${S}.tags_base (id int PRIMARY KEY, name text NOT NULL);
INSERT INTO ${S}.tags_base VALUES (1, 'red'), (2, 'blue');
CREATE VIEW ${S}.tags AS SELECT DISTINCT id, name FROM ${S}.tags_base;
CREATE RULE tags_update AS ON UPDATE TO ${S}.tags DO INSTEAD
  UPDATE ${S}.tags_base SET name = NEW.name WHERE id = OLD.id RETURNING tags_base.id, tags_base.name;
CREATE TABLE ${S}.keyed_base (id text PRIMARY KEY, name text);
INSERT INTO ${S}.keyed_base VALUES ('k1', 'one');
CREATE VIEW ${S}.keyed AS SELECT id, name FROM ${S}.keyed_base;
CREATE FUNCTION ${S}.keyed_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO ${S}.keyed_base VALUES (coalesce(NEW.id, 'k-' || md5(random()::text)), NEW.name);
  IF NEW.name = 'lose the key' THEN NEW.id := NULL; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER keyed_insert INSTEAD OF INSERT ON ${S}.keyed
  FOR EACH ROW EXECUTE FUNCTION ${S}.keyed_insert();
`;

after(async () => {
  await closeTestPools();
});

/** A failure as our database reports it (drizzle wraps the driver's). */
const raised = async (sqlstate: string) => {
  try {
    await db.execute(
      sql.raw(
        `DO $$ BEGIN RAISE EXCEPTION 'raised for the test' USING ERRCODE = '${sqlstate}'; END $$`,
      ),
    );
    return null;
  } catch (error) {
    return error instanceof Error ? error : null;
  }
};

describe("which failed attempts are retried", { skip: connectedSuiteSkip }, () => {
  test("a lost, refused or unroutable connection (DNS included) and a session the server ended", async () => {
    // As Node reports them while a pool reconnects through a restart or failover.
    const failures: [code: string, syscall: string][] = [
      ["ECONNREFUSED", "connect"],
      ["ECONNRESET", "read"],
      ["ECONNABORTED", "read"],
      ["EHOSTUNREACH", "connect"],
      ["ENETUNREACH", "connect"],
      ["ETIMEDOUT", "connect"],
      ["ENOTFOUND", "getaddrinfo"],
      ["EAI_AGAIN", "getaddrinfo"],
    ];
    for (const [code, syscall] of failures) {
      const error = Object.assign(new Error(`${syscall} ${code} db.internal`), { code, syscall });
      assert.equal(isRetryable(error), true, code);
    }
    for (const sqlstate of ["57P01", "57P05", "08006", "40P01"]) {
      const error = await raised(sqlstate);
      assert.ok(error);
      assert.equal(isRetryable(error), true, sqlstate);
    }
    // A data or code bug no retry fixes.
    const bug = await raised("22P05");
    assert.ok(bug);
    assert.equal(isRetryable(bug), false);
    assert.equal(isRetryable(new Error("plain")), false);
  });
});

describe("record bookkeeping", { skip: connectedSuiteSkip }, () => {
  let proxy: PgProxy;
  let fixture: ConnectedFixture;
  let owner: TestWorkspace;
  let managed: Target;
  let connected: Target;
  /** Both, for the tests that run on managed and connected sources alike. */
  let targets: Target[] = [];
  const contacts = { email: "", id: "", manager: "", name: "", note: "", objectId: "" };

  before(async () => {
    proxy = await startPgProxy(targetOf(customerDatabaseUrl()));
    fixture = await createConnectedFixture(
      CONNECTED_FIXTURE,
      ["people", "contacts", "docs", "tags", "keyed"],
      { via: { host: "127.0.0.1", port: proxy.port } },
    );
    const people = await getObject(fixture.owner.workspace, "people");
    const source = await db.query.dataSource.findFirst({ where: { id: fixture.dataSourceId } });
    connected = {
      kind: "connected",
      nameId: people.attributes.find((row) => row.columnName === "name")?.id ?? "",
      noteId: await noteAttribute(fixture.owner.workspace, people.object.id),
      objectId: people.object.id,
      organizationId: fixture.owner.organizationId,
      slug: "people",
      source: (text, params = []) => fixture.customer.unsafe(text, params),
      sourceName: source?.name ?? "",
      table: `${fixture.S}.people`,
      workspace: fixture.owner.workspace,
    };
    owner = await createTestWorkspace("Bookkeeping");
    await ensureWorkspace(owner.organizationId);
    const managedPeople = await getObject(owner.workspace, "people");
    managed = {
      kind: "managed",
      nameId: managedPeople.attributes.find((row) => row.slug === "name")?.id ?? "",
      noteId: await noteAttribute(owner.workspace, managedPeople.object.id),
      objectId: managedPeople.object.id,
      organizationId: owner.organizationId,
      slug: "people",
      source: (text, params = []) => app().unsafe(text, params),
      sourceName: "Workspace database",
      table: `${quoteIdent(managedSchemaName(owner.organizationId))}.people`,
      workspace: owner.workspace,
    };
    targets = [managed, connected];
    const contactsObject = await getObject(fixture.owner.workspace, "contacts");
    const idOf = (column: string) =>
      contactsObject.attributes.find((row) => row.columnName === column)?.id ?? "";
    Object.assign(contacts, {
      email: idOf("email"),
      id: idOf("id"),
      manager: idOf("manager_id"),
      name: idOf("name"),
      note: await noteAttribute(fixture.owner.workspace, contactsObject.object.id),
      objectId: contactsObject.object.id,
    });
    for (const view of ["tags", "keyed"]) {
      const { object } = await getObject(fixture.owner.workspace, view);
      await updateObject(fixture.owner.workspace, { id: object.id, primaryKey: ["id"] });
    }
  });

  afterEach(() => {
    proxy.clearRules();
  });

  after(async () => {
    try {
      await owner.remove();
      await fixture.remove();
    } finally {
      await proxy.close();
    }
  });

  test("B1 create, update and delete each book one event: exact changes, rising seq, seq times", async () => {
    for (const target of targets) {
      const started = new Date(Date.now() - 1000);
      const created = await createRecord(target.workspace, {
        object: target.slug,
        values: { [target.nameId]: "Ada", [target.noteId]: "first" },
      });
      const recordId = created.record.id;
      const updated = await updateRecord(target.workspace, {
        object: target.slug,
        recordId,
        values: { [target.nameId]: "Ada L.", [target.noteId]: "second" },
      });
      const deleted = await deleteRecords(target.workspace, {
        object: target.slug,
        recordIds: [recordId],
      });
      assert.equal(created.warning, undefined);
      assert.equal(updated.warning, undefined);
      assert.deepEqual(deleted, { deleted: 1 });
      const events = await eventsOf(target.objectId, recordId);
      const { nameId, noteId } = target;
      assert.deepEqual(
        events.map((event) => [event.kind, event.changes]),
        [
          [
            "created",
            [
              { after: "Ada", attributeId: nameId, before: null },
              { after: "first", attributeId: noteId, before: null },
            ],
          ],
          [
            "updated",
            [
              { after: "Ada L.", attributeId: nameId, before: "Ada" },
              { after: "second", attributeId: noteId, before: "first" },
            ],
          ],
          ["deleted", []],
        ],
        target.kind,
      );
      const [create, update, remove] = events;
      assert.ok(create && update && remove);
      assert.ok(create.seq < update.seq && update.seq < remove.seq, "seq rises");
      assert.equal(
        new Set(events.map((event) => event.writeId)).size,
        3,
        "each event carries its write's id",
      );
      for (const [index, event] of events.entries()) {
        assert.ok(
          event.createdAt >= started && event.createdAt <= new Date(),
          "dated when its seq was taken",
        );
        const previous = events[index - 1];
        assert.ok(!previous || previous.createdAt <= event.createdAt, "times follow seq");
      }
      assert.deepEqual(await cellsOf(target.objectId, recordId), []);
    }
  });

  test("B2-B4 a source that refuses at COMMIT leaves no event, no cell, and nothing for a later create", async () => {
    const write = fixture.owner.workspace;
    // B2: a deferred unique violation is a CONFLICT.
    await updateRecord(write, {
      object: "contacts",
      recordId: "2",
      values: { [contacts.note]: "kept" },
    });
    const bobEvents = await eventsOf(contacts.objectId, "2");
    await assert.rejects(
      updateRecord(write, {
        object: "contacts",
        recordId: "2",
        values: { [contacts.email]: "ann@x.io", [contacts.note]: "duplicate" },
      }),
      hasCode("CONFLICT"),
    );
    assert.deepEqual(await eventsOf(contacts.objectId, "2"), bobEvents);
    assert.deepEqual(await valuesOf(contacts.objectId, "2"), ["kept"]);
    // B3: a deferred foreign key violation.
    await assert.rejects(
      updateRecord(write, {
        object: "contacts",
        recordId: "3",
        values: { [contacts.manager]: "999", [contacts.note]: "orphan" },
      }),
      hasCode("BAD_REQUEST"),
    );
    assert.deepEqual(await eventsOf(contacts.objectId, "3"), []);
    assert.deepEqual(await cellsOf(contacts.objectId, "3"), []);
    // B4: a create refused at COMMIT plants nothing under its id.
    await assert.rejects(
      createRecord(write, {
        object: "contacts",
        values: {
          [contacts.email]: "ann@x.io",
          [contacts.id]: 500,
          [contacts.name]: "Duplicate",
          [contacts.note]: "planted",
        },
      }),
      hasCode("CONFLICT"),
    );
    assert.deepEqual(await eventsOf(contacts.objectId, "500"), []);
    assert.deepEqual(await cellsOf(contacts.objectId, "500"), []);
    const { record } = await createRecord(write, {
      object: "contacts",
      values: { [contacts.email]: "new@x.io", [contacts.id]: 500, [contacts.name]: "New" },
    });
    assert.equal(record.values[contacts.note], null);
    assert.deepEqual(await kindsOf(contacts.objectId, "500"), ["created"]);
  });

  test("B5/B18 bookkeeping refused until the budget: writes with a source part warn, overlay-only ones fail", async () => {
    const setups = await Promise.all(
      targets.map(async (target) => ({
        r1: await newRecord(target, "One", "one"),
        r2: await newRecord(target, "Two", "two"),
        r3: await newRecord(target, "Three"),
        r4: await newRecord(target, "Four", "four"),
        r5: await newRecord(target, "Five", "five"),
        target,
      })),
    );
    const cellsBefore = await Promise.all(
      setups.map(({ r1, r2, r4, r5, target }) =>
        Promise.all([r1, r2, r4, r5].map((id) => cellsOf(target.objectId, id))),
      ),
    );
    const run = ({ r1, r2, r3, r4, r5, target }: (typeof setups)[number]) =>
      withAppTrigger("record_event", target.organizationId, REFUSE, () =>
        Promise.all([
          timed(
            createRecord(target.workspace, {
              object: target.slug,
              values: { [target.nameId]: "Created", [target.noteId]: "lost" },
            }),
          ),
          timed(
            updateRecord(target.workspace, {
              object: target.slug,
              recordId: r1,
              values: { [target.nameId]: "One!", [target.noteId]: "lost" },
            }),
          ),
          timed(
            updateRecords(target.workspace, {
              object: target.slug,
              updates: [
                { recordId: r2, values: { [target.nameId]: "Two!", [target.noteId]: "lost" } },
                { recordId: r3, values: { [target.nameId]: "Three!" } },
              ],
            }),
          ),
          timed(deleteRecords(target.workspace, { object: target.slug, recordIds: [r4] })),
          timed(
            updateRecord(target.workspace, {
              object: target.slug,
              recordId: r5,
              values: { [target.noteId]: "lost" },
            }),
          ),
        ]),
      );
    const {
      details,
      logged,
      value: outcomes,
    } = await capturingErrors(() => Promise.all(setups.map(run)));
    for (const [index, setup] of setups.entries()) {
      const { r1, r2, r3, r4, r5, target } = setup;
      const [created, updated, updatedMany, deleted, overlayOnly] = outcomes[index] ?? [];
      assert.ok(created && updated && updatedMany && deleted && overlayOnly);
      for (const outcome of [created, updated, updatedMany, deleted, overlayOnly]) {
        assert.ok(
          outcome.ms > BOOKKEEPING_BUDGET_MS - 3000 && outcome.ms < BOOKKEEPING_BUDGET_MS + 6000,
          `${target.kind}: settled after ${outcome.ms} ms, at the budget`,
        );
      }
      const createdId = created.value?.record.id ?? "";
      assert.deepEqual(created.value?.warning, savedWithout(target, [createdId], [target.noteId]));
      assert.deepEqual(updated.value?.warning, savedWithout(target, [r1], [target.noteId]));
      assert.deepEqual(updatedMany.value?.warning, savedWithout(target, [r2, r3], [target.noteId]));
      assert.deepEqual(deleted.value, { deleted: 1, warning: deletedWithout(target, [r4]) });
      // B18: nothing was written anywhere, so the overlay-only update fails.
      assert.ok(
        overlayOnly.error && hasCode("SERVICE_UNAVAILABLE")(overlayOnly.error),
        String(overlayOnly.error),
      );
      assert.equal(overlayOnly.error.message, "Couldn't save the change. Try again.");
      // The source changes stand; none of our cells changed, none is half-written.
      assert.equal(await nameIn(target, createdId), "Created");
      assert.equal(await nameIn(target, r1), "One!");
      assert.equal(await nameIn(target, r2), "Two!");
      assert.equal(await nameIn(target, r4), null);
      assert.deepEqual(await cellsOf(target.objectId, createdId), []);
      assert.deepEqual(
        await Promise.all([r1, r2, r4, r5].map((id) => cellsOf(target.objectId, id))),
        cellsBefore[index],
      );
      for (const id of [createdId, r1, r2, r3, r4, r5]) {
        const kinds = await kindsOf(target.objectId, id);
        assert.ok(
          kinds.every((kind) => kind === "created"),
          `${id}: ${kinds.join(",")}`,
        );
      }
    }
    // One error log per write, each with its id, and the seq a write with a source part took.
    assert.equal(
      logged.filter((line) => line.includes("saved to the source, bookkeeping failed")).length,
      8,
    );
    assert.equal(
      logged.filter((line) => line.includes("bookkeeping failed, nothing was saved")).length,
      2,
    );
    assert.equal(new Set(details.map((detail) => detail.writeId)).size, 10);
    const seqs = details.flatMap((detail) => (detail.seq === null ? [] : [detail.seq]));
    assert.equal(new Set(seqs).size, 8, "the eight writes with a source part took one each");

    // An error no retry fixes warns at the first failure, never as an error.
    for (const target of targets) {
      const recordId = await newRecord(target, "Six");
      const outcome = await withAppTrigger(
        "record_event",
        target.organizationId,
        REFUSE_FOR_GOOD,
        () =>
          timed(
            updateRecord(target.workspace, {
              object: target.slug,
              recordId,
              values: { [target.nameId]: "Six!" },
            }),
          ),
      );
      assert.equal(outcome.error, null);
      assert.ok(outcome.ms < 2000, `warned after ${outcome.ms} ms`);
      assert.deepEqual(outcome.value?.warning, savedWithout(target, [recordId], []));
    }
  });

  test("B6 bookkeeping refused once books on a retry: one event, no warning", async () => {
    for (const target of targets) {
      const recordId = await newRecord(target, "Once");
      const counter = await createCounter();
      try {
        const { warning } = await withAppTrigger(
          "record_event",
          target.organizationId,
          `IF ${counter.first} THEN ${REFUSE} END IF;`,
          () =>
            updateRecord(target.workspace, {
              object: target.slug,
              recordId,
              values: { [target.nameId]: "Twice", [target.noteId]: "kept" },
            }),
        );
        assert.equal(warning, undefined);
        assert.equal(await counter.count(), 2, "refused, then booked");
      } finally {
        await counter.drop();
      }
      const events = await eventsOf(target.objectId, recordId);
      assert.deepEqual(
        events.map((event) => event.kind),
        ["created", "updated"],
      );
      assert.deepEqual(await valuesOf(target.objectId, recordId), ["kept"]);
    }
  });

  test("B7 our transaction outlasting its statement timeout is retried to the budget; the source isn't held", async () => {
    const recordIds = await Promise.all(targets.map((target) => newRecord(target, "Slow")));
    const outcomes = await Promise.all(
      targets.map((target, index) =>
        withAppTrigger("record_event", target.organizationId, "PERFORM pg_sleep(4);", async () => {
          const recordId = recordIds[index] ?? "";
          const write = timed(
            updateRecord(target.workspace, {
              object: target.slug,
              recordId,
              values: { [target.nameId]: "Slower", [target.noteId]: "never" },
            }),
          );
          await sleep(1000);
          const direct = await timed(
            target.source(`UPDATE ${target.table} SET name = 'Direct' WHERE id::text = $1`, [
              recordId,
            ]),
          );
          return { direct, write: await write };
        }),
      ),
    );
    for (const [index, target] of targets.entries()) {
      const outcome = outcomes[index];
      assert.ok(outcome);
      assert.equal(outcome.direct.error, null);
      assert.ok(outcome.direct.ms < 200, `a direct update took ${outcome.direct.ms} ms`);
      assert.equal(outcome.write.error, null);
      assert.ok(
        outcome.write.ms < BOOKKEEPING_BUDGET_MS + 5000,
        `the warning came after ${outcome.write.ms} ms`,
      );
      assert.deepEqual(
        outcome.write.value?.warning,
        savedWithout(target, [recordIds[index] ?? ""], [target.noteId]),
      );
    }
  });

  test("B8 a lock on a cell, released at 2 s, lets bookkeeping finish; held past the budget, the write warns", async () => {
    const results = await Promise.all(
      targets.flatMap((target) => [
        behindALock(target, 2000),
        behindALock(target, BOOKKEEPING_BUDGET_MS + 1000),
      ]),
    );
    for (const [index, target] of targets.entries()) {
      const released = results[index * 2];
      const held = results[index * 2 + 1];
      assert.ok(released && held);
      for (const result of [released, held]) {
        assert.equal(result.committedEarly, "Unlocked", "the source committed at once");
        assert.equal(result.outcome.error, null);
      }
      assert.equal(released.outcome.value?.warning, undefined);
      assert.deepEqual(await valuesOf(target.objectId, released.recordId), ["after"]);
      assert.deepEqual(
        held.outcome.value?.warning,
        savedWithout(target, [held.recordId], [target.noteId]),
      );
      assert.deepEqual(await valuesOf(target.objectId, held.recordId), ["before"]);
    }
  });

  test("B9 a slow source COMMIT holds nothing of ours, and the bookkeeping lands after it", async () => {
    const ids = Array.from({ length: 12 }, (_, index) => String(101 + index));
    proxy.addRule({
      action: { kind: "delay", ms: 4000 },
      inTransaction: /UPDATE/u,
      match: COMMIT,
    });
    const writes = Promise.all(
      ids.map((recordId) =>
        timed(
          updateRecord(connected.workspace, {
            object: "people",
            recordId,
            values: { [connected.nameId]: "Slow", [connected.noteId]: "landed" },
          }),
        ),
      ),
    );
    await sleep(1500);
    const unrelated = await timed(
      Promise.all(Array.from({ length: 10 }, () => db.execute(sql`SELECT 1`))),
    );
    assert.equal(unrelated.error, null);
    assert.ok(unrelated.ms < 200, `unrelated queries took ${unrelated.ms} ms`);
    for (const recordId of ids) {
      assert.deepEqual(await eventsOf(connected.objectId, recordId), [], "nothing booked yet");
    }
    for (const write of await writes) {
      assert.equal(write.error, null);
      assert.equal(write.value?.warning, undefined);
    }
    for (const recordId of ids) {
      const events = await eventsOf(connected.objectId, recordId);
      assert.equal(events.length, 1);
    }
  });

  test("B10 eight workspaces' slow COMMITs hold up neither another workspace's managed write nor its read", async () => {
    const others = await Promise.all(
      Array.from({ length: 8 }, () =>
        createConnectedFixture(
          (S) => `CREATE TABLE ${S}.people (id int PRIMARY KEY, name text NOT NULL);
                  INSERT INTO ${S}.people SELECT i, 'P' || i FROM generate_series(1, 3) AS i;`,
          ["people"],
          { via: { host: "127.0.0.1", port: proxy.port } },
        ),
      ),
    );
    const recordId = await newRecord(managed, "Not held up");
    try {
      proxy.addRule({
        action: { kind: "delay", ms: 3500 },
        inTransaction: /UPDATE/u,
        match: COMMIT,
      });
      const done = new AbortController();
      const theirs = others.flatMap((other) =>
        ["1", "2", "3"].map(async (id) => {
          const people = await getObject(other.owner.workspace, "people");
          const name = people.attributes.find((row) => row.columnName === "name")?.id ?? "";
          for (let round = 0; !done.signal.aborted; round += 1) {
            await updateRecord(other.owner.workspace, {
              object: "people",
              recordId: id,
              values: { [name]: `round ${round}` },
            }).catch(() => null);
          }
        }),
      );
      try {
        await sleep(1500);
        const write = await timed(
          updateRecord(managed.workspace, {
            object: "people",
            recordId,
            values: { [managed.nameId]: "Still quick", [managed.noteId]: "quick" },
          }),
        );
        const read = await timed(
          getRecords(managed.workspace, { object: "people", recordIds: [recordId] }),
        );
        assert.equal(write.error, null);
        assert.equal(write.value?.warning, undefined);
        assert.ok(write.ms < 500, `the managed update took ${write.ms} ms`);
        assert.equal(read.error, null);
        assert.ok(read.ms < 500, `the managed read took ${read.ms} ms`);
      } finally {
        done.abort();
        proxy.clearRules();
        await Promise.all(theirs);
      }
    } finally {
      await Promise.all(others.map((other) => other.remove()));
    }
  });

  /** Sets connected record `recordId`'s name and note to `value`. */
  const both = (recordId: string, value: string) =>
    updateRecord(connected.workspace, {
      object: "people",
      recordId,
      values: { [connected.nameId]: value, [connected.noteId]: value },
    });

  /** A record's events as `name:before->after, note:…`, in timeline order. */
  const timelineOf = async (target: Target, recordId: string) => {
    const events = await eventsOf(target.objectId, recordId);
    return events.map((event) =>
      `${event.kind} ${event.changes
        .map(
          (change) =>
            `${change.attributeId === target.nameId ? "name" : "note"}:${String(change.before)}->${String(change.after)}`,
        )
        .join(", ")}`.trim(),
    );
  };

  test("B11 with every COMMIT slow, the later write's note stands and its event shows the earlier one's", async () => {
    await connected.source(`UPDATE ${connected.table} SET name = 'Orig' WHERE id = 201`);
    proxy.addRule({
      action: { kind: "delay", ms: 4000 },
      inTransaction: /UPDATE/u,
      match: COMMIT,
    });
    const a = timed(both("201", "A"));
    await sleep(1000);
    // B waits for A's row lock: the source commits it after A.
    const b = timed(both("201", "B"));
    const [first, second] = await Promise.all([a, b]);
    assert.equal(first.error, null);
    assert.equal(second.error, null);
    assert.equal(await nameIn(connected, "201"), "B");
    assert.deepEqual(await valuesOf(connected.objectId, "201"), ["B"]);
    assert.deepEqual(await timelineOf(connected, "201"), [
      "updated name:Orig->A, note:null->A",
      "updated name:A->B, note:A->B",
    ]);
  });

  test("B12 a later write booking first, while the earlier one's first attempt fails, keeps its note", async () => {
    await connected.source(`UPDATE ${connected.table} SET name = 'Orig' WHERE id = 202`);
    const counter = await createCounter();
    try {
      await withAppTrigger(
        "record_event",
        connected.organizationId,
        // A's first attempt (its event says name → A) holds its locks a while, then fails.
        `IF NEW.changes::text LIKE '%"after": "A"%' THEN
           IF ${counter.first} THEN PERFORM pg_sleep(0.8); ${REFUSE} END IF;
         END IF;`,
        async () => {
          // A's COMMIT is slow enough for B to queue behind A's row lock.
          proxy.addRule({
            action: { kind: "delay", ms: 500 },
            inTransaction: /UPDATE/u,
            match: COMMIT,
            once: true,
          });
          const a = timed(both("202", "A"));
          await sleep(200);
          const b = timed(both("202", "B"));
          const [first, second] = await Promise.all([a, b]);
          assert.equal(first.error, null);
          assert.equal(first.value?.warning, undefined);
          assert.equal(second.error, null);
          assert.equal(second.value?.warning, undefined);
        },
      );
      assert.ok((await counter.count()) >= 1, "A's first attempt failed");
    } finally {
      await counter.drop();
    }
    assert.equal(await nameIn(connected, "202"), "B");
    assert.deepEqual(await valuesOf(connected.objectId, "202"), ["B"]);
    // A's event comes first (the source applied it first: its seq is lower), without the note
    // B's write replaced before anyone saw it.
    assert.deepEqual(await timelineOf(connected, "202"), [
      "updated name:Orig->A",
      "updated name:A->B, note:null->B",
    ]);
  });

  test("B13 an update with a slow COMMIT, then a delete: no cell survives, a reused id inherits nothing", async () => {
    proxy.addRule({
      action: { kind: "delay", ms: 3000 },
      inTransaction: /UPDATE/u,
      match: COMMIT,
      once: true,
    });
    const update = timed(both("203", "secret"));
    await sleep(500);
    const removed = timed(
      deleteRecords(connected.workspace, { object: "people", recordIds: ["203"] }),
    );
    const [first, second] = await Promise.all([update, removed]);
    assert.equal(first.error, null, "the update stands, read back or not");
    assert.equal(second.error, null);
    assert.equal(second.value?.deleted, 1);
    assert.deepEqual(await cellsOf(connected.objectId, "203"), []);
    const kinds = await kindsOf(connected.objectId, "203");
    assert.deepEqual(kinds, ["updated", "deleted"]);
    await connected.source(`INSERT INTO ${connected.table} VALUES (203, 'Someone else')`);
    const [reused] = await getRecords(connected.workspace, {
      object: "people",
      recordIds: ["203"],
    });
    assert.equal(reused?.values[connected.noteId], null);
  });

  /** B13: races a write with a delete of `recordId`, the write booking first or second. */
  const raceWriteWithDelete = async (recordId: string, writeBooksFirst: boolean) => {
    await both(recordId, "old");
    const blockWrite = await createSwitch(!writeBooksFirst);
    try {
      await withAppTrigger(
        "record_event",
        connected.organizationId,
        `IF NEW.kind = 'updated' AND NEW.record_id = '${recordId}' AND ${blockWrite.on} THEN ${REFUSE} END IF;`,
        async () => {
          // The delete is sent first, but its DELETE reaches the source a second late: the source
          // applies the write first, so the write's seq is the lower one.
          proxy.addRule({
            action: { kind: "delay", ms: 1000 },
            match: /DELETE FROM/u,
            once: true,
          });
          const removed = timed(
            deleteRecords(connected.workspace, { object: "people", recordIds: [recordId] }),
          );
          await sleep(300);
          const write = timed(both(recordId, "W"));
          if (writeBooksFirst) {
            const written = await write;
            assert.equal(written.error, null);
            assert.equal(written.value?.warning, undefined);
          }
          const deleted = await removed;
          assert.equal(deleted.error, null);
          assert.deepEqual(deleted.value, { deleted: 1 });
          await blockWrite.set(false);
          const written = await write;
          assert.equal(written.error, null);
          if (!writeBooksFirst) {
            assert.deepEqual(
              written.value?.warning,
              warningOf(
                `Saved to ${connected.sourceName}, but some field values weren't kept: the record was deleted at the same time.`,
                [recordId],
                [connected.noteId],
              ),
            );
          }
        },
      );
    } finally {
      await blockWrite.drop();
    }
    assert.deepEqual(
      await cellsOf(connected.objectId, recordId),
      [],
      `${recordId}: nothing survives`,
    );
    const kinds = await kindsOf(connected.objectId, recordId);
    assert.deepEqual(kinds.slice(-2), ["updated", "deleted"], "the delete comes last");
  };

  test("B13 (I6) a write sent after a delete but applied before it keeps nothing, in either booking order", async () => {
    await raceWriteWithDelete("211", true);
    await raceWriteWithDelete("212", false);
  });

  /** The connected people's id attribute (explicit-id creates). */
  const idAttribute = async () => {
    const people = await getObject(connected.workspace, "people");
    return people.attributes.find((row) => row.columnName === "id")?.id;
  };

  test("B14 a delete whose bookkeeping fails warns; a later create of the id inherits nothing", async () => {
    await both("204", "stale");
    const outcome = await withAppTrigger(
      "record_event",
      connected.organizationId,
      `IF NEW.kind = 'deleted' THEN ${REFUSE_FOR_GOOD} END IF;`,
      () => deleteRecords(connected.workspace, { object: "people", recordIds: ["204"] }),
    );
    assert.deepEqual(outcome, { deleted: 1, warning: deletedWithout(connected, ["204"]) });
    assert.deepEqual(
      await valuesOf(connected.objectId, "204"),
      ["stale"],
      "the delete's bookkeeping didn't run",
    );
    const { record } = await createRecord(connected.workspace, {
      object: "people",
      values: { [connected.nameId]: "Reborn" },
    });
    assert.notEqual(record.id, "204");
    const id = (await idAttribute()) ?? "";
    const reborn = await createRecord(connected.workspace, {
      object: "people",
      values: { [connected.nameId]: "Reborn", [id]: 204 },
    });
    assert.equal(reborn.record.id, "204");
    assert.equal(reborn.record.values[connected.noteId], null);
    assert.deepEqual(await cellsOf(connected.objectId, "204"), []);
  });

  /** Waits until the source row `recordId` is gone (or there, with `present`). */
  const untilRow = async (recordId: string, present: boolean) => {
    for (let wait = 0; wait < 200; wait += 1) {
      if (((await nameIn(connected, recordId)) !== null) === present) {
        return;
      }
      await sleep(20);
    }
    assert.fail(`row ${recordId} never ${present ? "appeared" : "went"}`);
  };

  test("B15 a create racing a delete of its id: its INSERT waits for the DELETE, so it keeps its values", async () => {
    const id = (await idAttribute()) ?? "";
    // Sent after the delete, before its COMMIT: the create's INSERT waits for the delete's, so
    // the source applies it after the delete and its seq is the higher one. It books after the
    // delete, then before it.
    /** Races an explicit-id create with a delete of `recordId`, the create booking first or second. */
    const race = async (recordId: string, createBooksFirst: boolean) => {
      await both(recordId, "old");
      const blockDeletes = await createSwitch(createBooksFirst);
      const blockCreates = await createSwitch(!createBooksFirst);
      try {
        await withAppTrigger(
          "record_event",
          connected.organizationId,
          `IF NEW.record_id = '${recordId}' AND ((NEW.kind = 'deleted' AND ${blockDeletes.on}) OR (NEW.kind = 'created' AND ${blockCreates.on})) THEN ${REFUSE} END IF;`,
          async () => {
            proxy.addRule({
              action: { kind: "delay", ms: 1500 },
              inTransaction: /DELETE FROM/u,
              match: COMMIT,
              once: true,
            });
            const removed = timed(
              deleteRecords(connected.workspace, { object: "people", recordIds: [recordId] }),
            );
            await sleep(500);
            const created = timed(
              createRecord(connected.workspace, {
                object: "people",
                values: {
                  [connected.nameId]: "New",
                  [connected.noteId]: "new",
                  [id]: Number(recordId),
                },
              }),
            );
            const [first, second] = createBooksFirst ? [created, removed] : [removed, created];
            const firstOutcome = await first;
            assert.equal(firstOutcome.error, null, String(firstOutcome.error));
            await blockDeletes.set(false);
            await blockCreates.set(false);
            const secondOutcome = await second;
            assert.equal(secondOutcome.error, null, String(secondOutcome.error));
            const createOutcome = await created;
            assert.equal(createOutcome.value?.warning, undefined);
            const removedOutcome = await removed;
            assert.deepEqual(removedOutcome.value, { deleted: 1 });
          },
        );
      } finally {
        await blockDeletes.drop();
        await blockCreates.drop();
      }
      assert.equal(await nameIn(connected, recordId), "New");
      assert.deepEqual(
        await valuesOf(connected.objectId, recordId),
        ["new"],
        `${recordId}: the new record keeps its note`,
      );
    };
    await race("205", false);
    await race("206", true);

    // An explicit-id create sent before the delete, whose INSERT reaches the source after the
    // DELETE and waits for it: applied after the delete, it keeps its values, booking second.
    await both("207", "old");
    const blockCreates = await createSwitch(true);
    try {
      await withAppTrigger(
        "record_event",
        connected.organizationId,
        `IF NEW.kind = 'created' AND NEW.record_id = '207' AND ${blockCreates.on} THEN ${REFUSE} END IF;`,
        async () => {
          proxy.addRule({ action: { kind: "delay", ms: 1000 }, match: /INSERT INTO/u, once: true });
          proxy.addRule({
            action: { kind: "delay", ms: 1500 },
            inTransaction: /DELETE FROM/u,
            match: COMMIT,
            once: true,
          });
          const created = timed(
            createRecord(connected.workspace, {
              object: "people",
              values: { [connected.nameId]: "Racer", [connected.noteId]: "racer", [id]: 207 },
            }),
          );
          await sleep(300);
          const removed = await deleteRecords(connected.workspace, {
            object: "people",
            recordIds: ["207"],
          });
          assert.deepEqual(removed, { deleted: 1 });
          await blockCreates.set(false);
          const outcome = await created;
          assert.equal(outcome.error, null);
          assert.equal(outcome.value?.warning, undefined);
        },
      );
    } finally {
      await blockCreates.drop();
    }
    assert.equal(await nameIn(connected, "207"), "Racer", "the record lives on");
    assert.deepEqual(await valuesOf(connected.objectId, "207"), ["racer"], "with its note");
    const kinds = await kindsOf(connected.objectId, "207");
    assert.deepEqual(kinds.slice(-2), ["deleted", "created"]);
  });

  test("B16 a delete booking after a re-create and an update of its id leaves them be", async () => {
    const id = (await idAttribute()) ?? "";
    await both("208", "old");
    const blockDeletes = await createSwitch(true);
    try {
      await withAppTrigger(
        "record_event",
        connected.organizationId,
        `IF NEW.kind = 'deleted' AND ${blockDeletes.on} THEN ${REFUSE} END IF;`,
        async () => {
          const removed = timed(
            deleteRecords(connected.workspace, { object: "people", recordIds: ["208"] }),
          );
          await untilRow("208", false);
          await sleep(300);
          await createRecord(connected.workspace, {
            object: "people",
            values: { [connected.nameId]: "Again", [connected.noteId]: "C", [id]: 208 },
          });
          await updateRecord(connected.workspace, {
            object: "people",
            recordId: "208",
            values: { [connected.noteId]: "U" },
          });
          await blockDeletes.set(false);
          const outcome = await removed;
          assert.equal(outcome.error, null);
          assert.equal(outcome.value?.warning, undefined);
        },
      );
    } finally {
      await blockDeletes.drop();
    }
    assert.deepEqual(await valuesOf(connected.objectId, "208"), ["U"]);
    const kinds = await kindsOf(connected.objectId, "208");
    assert.deepEqual(kinds.slice(-3), ["deleted", "created", "updated"]);
  });

  test("B17 cell writes against a user's write: the one booked last wins; a lower seq never overwrites a higher", async () => {
    const recordId = await newRecord(managed, "Enriched");
    const note = managed.noteId;
    const aiDone = (value: string) =>
      setRecordCells(managed.workspace, {
        cells: [{ attributeId: note, recordId, status: "done", value }],
        object: "people",
      });
    const user = (value: string) =>
      updateRecord(managed.workspace, { object: "people", recordId, values: { [note]: value } });
    const noteOf = async () => {
      const [cell] = await cellsOf(managed.objectId, recordId);
      return cell ? [cell.status, cell.value] : null;
    };

    await aiDone("AI");
    await user("User");
    assert.deepEqual(await noteOf(), ["done", "User"]);

    // Writes without a source part take their seq when they book: the AI's write, sent first but
    // booked last, lands over the user's, and its enrichment shows what it replaced.
    const blockEnrichment = await createSwitch(true);
    try {
      await withAppTrigger(
        "record_event",
        managed.organizationId,
        `IF NEW.kind = 'enriched' AND ${blockEnrichment.on} THEN ${REFUSE} END IF;`,
        async () => {
          const ai = timed(aiDone("AI again"));
          await sleep(300);
          await user("User again");
          await blockEnrichment.set(false);
          const enriched = await ai;
          assert.equal(enriched.error, null);
        },
      );
    } finally {
      await blockEnrichment.drop();
    }
    assert.deepEqual(await noteOf(), ["done", "AI again"]);
    const events = await eventsOf(managed.objectId, recordId);
    assert.deepEqual(
      events.map((event) => [event.kind, event.changes.map((change) => change.after)]),
      [
        ["created", ["Enriched"]],
        ["enriched", ["AI"]],
        ["updated", ["User"]],
        ["updated", ["User again"]],
        ["enriched", ["AI again"]],
      ],
    );
    assert.equal(events.at(-1)?.changes[0]?.before, "User again");

    // A write with a source part took its seq in its source transaction. Booked after a write
    // with a higher seq set the note, it leaves the note be, and lists only its column change.
    const [taken] = await db.execute(sql`SELECT ${NEXT_SEQ}::int AS seq, now()::text AS at`);
    const sourceSeq = z.object({ at: z.string(), seq: z.number() }).parse(taken);
    await user("User, last");
    const late = await runBookkeeping(
      updatedPlan(
        {
          actor: managed.workspace.actor,
          floorSeq: sourceSeq.seq,
          objectId: managed.objectId,
          organizationId: managed.organizationId,
          sourceSeq,
          writeId: randomUUID(),
        },
        [
          {
            cells: [
              {
                attributeId: note,
                error: null,
                provenance: { actor: managed.workspace.actor },
                recordId,
                status: "done",
                value: "Source, earlier",
              },
            ],
            columns: [{ attributeId: managed.nameId, column: "name" }],
            recordId,
          },
        ],
        {
          before: new Map([[recordId, { id: recordId, values: { name: "Enriched" } }]]),
          rows: [{ id: recordId, values: { name: "Renamed" } }],
        },
      ),
      { label: "test", sourceWritten: true, startedAt: Date.now() },
    );
    assert.equal(late.ok, true);
    assert.deepEqual(await noteOf(), ["done", "User, last"]);
    const afterLate = await eventsOf(managed.objectId, recordId);
    const lateEvent = afterLate.find((event) => event.seq === sourceSeq.seq);
    assert.deepEqual(lateEvent?.changes, [
      { after: "Renamed", attributeId: managed.nameId, before: "Enriched" },
    ]);

    // A status-only write gets one attempt: refused once, it fails, and isn't retried.
    const counter = await createCounter();
    try {
      const outcome = await withAppTrigger(
        "record_value",
        managed.organizationId,
        `IF NEW.status = 'queued' AND ${counter.first} THEN ${REFUSE} END IF;`,
        () =>
          timed(
            setRecordCells(managed.workspace, {
              cells: [{ attributeId: note, recordId, status: "queued" }],
              object: "people",
            }),
          ),
      );
      assert.ok(
        outcome.error && hasCode("SERVICE_UNAVAILABLE")(outcome.error),
        String(outcome.error),
      );
      assert.equal(await counter.count(), 1, "one attempt");
    } finally {
      await counter.drop();
    }
    assert.deepEqual(await noteOf(), ["done", "User, last"]);
  });

  test("B19 an attribute deleted while a write books: the rest books, no FK error", async () => {
    const extra = await noteAttribute(managed.workspace, managed.objectId, `Extra ${hex()}`);
    const recordId = await newRecord(managed, "Attributes");
    const deleter = await app().reserve();
    try {
      await deleter.unsafe("BEGIN");
      await deleter.unsafe("DELETE FROM attribute WHERE id = $1", [extra]);
      const write = timed(
        updateRecord(managed.workspace, {
          object: "people",
          recordId,
          values: { [extra]: "gone", [managed.nameId]: "Kept", [managed.noteId]: "kept" },
        }),
      );
      await sleep(800);
      await deleter.unsafe("COMMIT");
      const outcome = await write;
      assert.equal(outcome.error, null, String(outcome.error));
      assert.equal(outcome.value?.warning, undefined);
    } finally {
      deleter.release();
    }
    const cells = await cellsOf(managed.objectId, recordId);
    assert.deepEqual(
      cells.map((cell) => [cell.attributeId, cell.value]),
      [[managed.noteId, "kept"]],
    );
    const [, updated] = await eventsOf(managed.objectId, recordId);
    assert.deepEqual(
      updated?.changes.map((change) => change.attributeId),
      [managed.nameId, managed.noteId],
    );
  });

  test("B20 deleting an object, or the workspace, during an AI fill: no deadlock, nothing left", async () => {
    const tenant = await createTestWorkspace("Fill");
    let removed = false;
    try {
      await ensureWorkspace(tenant.organizationId);
      const { object } = await createObject(tenant.workspace, {
        icon: "box",
        labelPlural: "Leads",
        labelSingular: "Lead",
      });
      const score = await noteAttribute(tenant.workspace, object.id, "Score");
      const table = `${quoteIdent(managedSchemaName(tenant.organizationId))}.${quoteIdent(object.sourceTable)}`;
      const leads = await app().unsafe(
        `INSERT INTO ${table} (id) SELECT gen_random_uuid() FROM generate_series(1, 60) RETURNING id::text AS id`,
      );
      const people = await getObject(tenant.workspace, "people");
      const persons = await app().unsafe(
        `SELECT id::text AS id FROM ${quoteIdent(managedSchemaName(tenant.organizationId))}.people`,
      );
      const peopleScore = await noteAttribute(tenant.workspace, people.object.id, "Score");
      const errors: Error[] = [];
      /** Fills `attributeId` on `rows` in batches until `stop` aborts. */
      const fill = async (
        objectId: string,
        attributeId: string,
        rows: readonly { id: string }[],
        stop: AbortSignal,
      ) => {
        for (let round = 0; !stop.aborted; round += 1) {
          const batch = rows.slice((round * 10) % rows.length, ((round * 10) % rows.length) + 10);
          try {
            await setRecordCells(tenant.workspace, {
              cells: batch.map((row) => ({
                attributeId,
                recordId: row.id,
                status: "done" as const,
                value: `round ${round}`,
              })),
              object: objectId,
            });
          } catch (error) {
            errors.push(error instanceof Error ? error : new Error(String(error)));
          }
        }
      };
      const stopLeads = new AbortController();
      const leadFills = Array.from({ length: 4 }, () =>
        fill(
          object.id,
          score,
          leads.map((row) => ({ id: String(row.id) })),
          stopLeads.signal,
        ),
      );
      await sleep(300);
      const dropped = await timed(deleteObject(tenant.workspace, object.id));
      stopLeads.abort();
      await Promise.all(leadFills);
      assert.equal(dropped.error, null, String(dropped.error));
      const [table_] = await app().unsafe(`SELECT to_regclass($1) AS oid`, [table]);
      assert.equal(table_?.oid, null, "the table went with the object");
      assert.deepEqual(await db.select().from(crmObject).where(eq(crmObject.id, object.id)), []);
      assert.deepEqual(
        await db.select().from(recordValue).where(eq(recordValue.objectId, object.id)),
        [],
      );
      assert.deepEqual(
        await db.select().from(recordEvent).where(eq(recordEvent.objectId, object.id)),
        [],
      );

      const stopPeople = new AbortController();
      const peopleFills = Array.from({ length: 4 }, () =>
        fill(
          people.object.id,
          peopleScore,
          persons.map((row) => ({ id: String(row.id) })),
          stopPeople.signal,
        ),
      );
      await sleep(300);
      const gone = await timed(tenant.remove());
      removed = true;
      stopPeople.abort();
      await Promise.all(peopleFills);
      assert.equal(gone.error, null, String(gone.error));
      assert.deepEqual(
        await db.select().from(organization).where(eq(organization.id, tenant.organizationId)),
        [],
      );
      assert.deepEqual(
        await db
          .select()
          .from(recordValue)
          .where(eq(recordValue.organizationId, tenant.organizationId)),
        [],
      );
      for (const error of errors) {
        assert.doesNotMatch(String(error.cause ?? error), /deadlock|40P01/u);
      }
    } finally {
      if (!removed) {
        await tenant.remove();
      }
    }
  });

  test("B21 a source json value holding \\u0000 books, its event cleaned", async () => {
    const docs = await getObject(connected.workspace, "docs");
    const body = docs.attributes.find((row) => row.columnName === "body")?.id ?? "";
    const { warning } = await updateRecord(connected.workspace, {
      object: "docs",
      recordId: "1",
      values: { [body]: { a: "clean" } },
    });
    assert.equal(warning, undefined);
    const [event] = await eventsOf(docs.object.id, "1");
    assert.deepEqual(event?.changes, [
      { after: { a: "clean" }, attributeId: body, before: { a: "xy" } },
    ]);
  });

  test("B22 a view that can't lock rows still records the values its update replaced", async () => {
    const tags = await getObject(connected.workspace, "tags");
    const name = tags.attributes.find((row) => row.columnName === "name")?.id ?? "";
    // Introspection counts a view written through a rule as read-only (it leaves rules and
    // triggers out); this one is written through its rule, and refuses row locks (DISTINCT).
    await db.update(attribute).set({ isReadOnly: false }).where(eq(attribute.id, name));
    await db.update(crmObject).set({ canUpdate: true }).where(eq(crmObject.id, tags.object.id));
    const { warning } = await updateRecord(connected.workspace, {
      object: "tags",
      recordId: "2",
      values: { [name]: "green" },
    });
    assert.equal(warning, undefined);
    const [event] = await eventsOf(tags.object.id, "2");
    assert.deepEqual(event?.changes, [{ after: "green", attributeId: name, before: "blue" }]);
  });

  test("B23 two updates of one record in one call book one merged event", async () => {
    for (const target of targets) {
      const recordId = await newRecord(target, "Orig");
      const { records } = await updateRecords(target.workspace, {
        object: target.slug,
        updates: [
          { recordId, values: { [target.nameId]: "Middle" } },
          { recordId, values: { [target.nameId]: "Final", [target.noteId]: "N" } },
        ],
      });
      assert.equal(records.length, 2);
      const [, merged, extra] = await eventsOf(target.objectId, recordId);
      assert.equal(extra, undefined);
      assert.deepEqual(merged?.changes, [
        { after: "Final", attributeId: target.nameId, before: "Orig" },
        { after: "N", attributeId: target.noteId, before: null },
      ]);
    }
  });

  test("B24 a write-only key gets ids and a warning without values", async () => {
    const writeOnly = createWorkspaceContext({
      actor: { id: "key", name: "Write-only key", type: "api_key" },
      organizationId: managed.organizationId,
      scopes: ["records:write"],
    });
    const result = await withAppTrigger(
      "record_event",
      managed.organizationId,
      REFUSE_FOR_GOOD,
      () =>
        createRecord(writeOnly, {
          object: "people",
          values: { [managed.nameId]: "Secret name", [managed.noteId]: "secret note" },
        }),
    );
    assert.deepEqual(result.record, { cells: {}, id: result.record.id, values: {} });
    assert.deepEqual(result.warning, savedWithout(managed, [result.record.id], [managed.noteId]));
    assert.doesNotMatch(JSON.stringify(result.warning), /secret/iu);
  });

  test("B25 the timeline and the workspace feed are ordered by seq, their times never running backwards", async () => {
    const recordId = await newRecord(managed, "Timeline", "1");
    await updateRecord(managed.workspace, {
      object: "people",
      recordId,
      values: { [managed.noteId]: "2" },
    });
    await commentOnRecord(managed.workspace, { message: "a note", object: "people", recordId });
    await updateRecord(managed.workspace, {
      object: "people",
      recordId,
      values: { [managed.nameId]: "3" },
    });
    const { events } = await listRecordEvents(managed.workspace, {
      limit: 50,
      object: "people",
      recordId,
    });
    assert.deepEqual(
      events.map((event) => event.kind),
      ["updated", "comment", "updated", "created"],
    );
    const stored = await eventsOf(managed.objectId, recordId);
    assert.deepEqual(events.map((event) => event.id).toReversed().length, stored.length);
    for (const [index, event] of events.entries()) {
      const next = events[index + 1];
      assert.ok(!next || next.createdAt <= event.createdAt, "times never run backwards");
    }
    const { activity } = await getWorkspaceSummary(managed.workspace);
    const mine = activity.filter((item) => item.recordId === recordId);
    assert.deepEqual(
      mine.map((item) => item.kind),
      ["updated", "comment", "updated", "created"],
    );
  });

  test("B26 a create whose read-back is cut returns its id; an update whose record is gone returns its id", async () => {
    proxy.addRule({
      action: { kind: "observe" },
      inTransaction: /INSERT INTO/u,
      match: COMMIT,
      onFire: () => {
        // The COMMIT's reply gets through; the next statement (the read-back) loses the connection.
        proxy.addRule({ action: { kind: "kill" }, match: /SELECT/u, once: true });
      },
      once: true,
    });
    const created = await createRecord(connected.workspace, {
      object: "people",
      values: { [connected.nameId]: "Cut off", [connected.noteId]: "booked" },
    });
    assert.deepEqual(created.record, { cells: {}, id: created.record.id, values: {} });
    assert.equal(created.warning, undefined);
    assert.equal(await nameIn(connected, created.record.id), "Cut off");
    assert.deepEqual(await valuesOf(connected.objectId, created.record.id), ["booked"]);

    const updated = await withAppTrigger(
      "record_event",
      connected.organizationId,
      "PERFORM pg_sleep(1);",
      async () => {
        const write = updateRecord(connected.workspace, {
          object: "people",
          recordId: "209",
          values: { [connected.nameId]: "Doomed" },
        });
        for (let wait = 0; wait < 100 && (await nameIn(connected, "209")) !== "Doomed"; wait += 1) {
          await sleep(20);
        }
        await connected.source(`DELETE FROM ${connected.table} WHERE id = 209`);
        return await write;
      },
    );
    assert.deepEqual(updated, { record: { cells: {}, id: "209", values: {} } });
  });

  test("B27 one workspace's 40 bulk updates don't hold up another workspace's writes", async () => {
    const busy = await createTestWorkspace("Busy");
    try {
      await ensureWorkspace(busy.organizationId);
      const people = await getObject(busy.workspace, "people");
      const name = people.attributes.find((row) => row.slug === "name")?.id ?? "";
      const note = await noteAttribute(busy.workspace, people.object.id);
      const rows = await app().unsafe(
        `INSERT INTO ${quoteIdent(managedSchemaName(busy.organizationId))}.people (name)
         SELECT 'Bulk ' || i FROM generate_series(1, 500) AS i RETURNING id::text AS id`,
      );
      const ids = rows.map((row) => String(row.id));
      // How many of the busy workspace's bookkeeping transactions are open at once: every one
      // takes the object's key (exclusively: 500 records), holding or waiting for it.
      const objectKey = `${busy.organizationId}:${people.object.id}`;
      let mostOpen = 0;
      const watching = new AbortController();
      const watch = (async () => {
        while (!watching.signal.aborted) {
          const [open] = await app().unsafe(
            `WITH key AS (SELECT hashtextextended($1, 0) AS k)
             SELECT count(DISTINCT l.pid)::int AS n FROM pg_locks l, key
             WHERE l.locktype = 'advisory' AND l.objsubid = 1
               AND l.classid::bigint = ((key.k >> 32) & 4294967295)
               AND l.objid::bigint = (key.k & 4294967295)`,
            [objectKey],
          );
          mostOpen = Math.max(mostOpen, Number(open?.n ?? 0));
          await sleep(10);
        }
      })();
      // Each of its bookkeeping attempts is slowed a little, so they pile up behind each other.
      const theirs = withAppTrigger(
        "record_event",
        busy.organizationId,
        `IF NEW.record_id = '${ids[0] ?? ""}' THEN PERFORM pg_sleep(0.3); END IF;`,
        () =>
          Promise.all(
            Array.from({ length: 40 }, (_, round) =>
              timed(
                updateRecords(busy.workspace, {
                  object: "people",
                  updates: ids.map((recordId) => ({
                    recordId,
                    values: { [name]: `Bulk ${round}`, [note]: `round ${round}` },
                  })),
                }),
              ),
            ),
          ),
      );
      await sleep(1500);
      const recordId = await newRecord(managed, "Elsewhere");
      const mine = await timed(
        updateRecord(managed.workspace, {
          object: "people",
          recordId,
          values: { [managed.nameId]: "Booked", [managed.noteId]: "booked" },
        }),
      );
      const overlayOnly = await timed(
        updateRecord(managed.workspace, {
          object: "people",
          recordId,
          values: { [managed.noteId]: "booked again" },
        }),
      );
      assert.equal(mine.error, null);
      assert.equal(mine.value?.warning, undefined);
      assert.ok(mine.ms < 2000, `the update took ${mine.ms} ms`);
      assert.equal(overlayOnly.error, null);
      assert.equal(overlayOnly.value?.warning, undefined);
      assert.ok(overlayOnly.ms < 2000, `the overlay-only update took ${overlayOnly.ms} ms`);
      await theirs;
      watching.abort();
      await watch;
      assert.ok(mostOpen >= 1, "the busy workspace's bookkeeping was seen");
      assert.ok(
        mostOpen <= 2,
        `${mostOpen} of the busy workspace's transactions were open at once`,
      );
    } finally {
      await busy.remove();
    }
  });

  /** The advisory locks held by the backend that holds this object's key, while it holds it. */
  const advisoryLocksOf = async (target: Target) => {
    const rows = await app().unsafe(
      `WITH key AS (SELECT hashtextextended($1, 0) AS k),
       holder AS (
         SELECT l.pid FROM pg_locks l, key
         WHERE l.locktype = 'advisory' AND l.granted AND l.objsubid = 1
           AND l.classid::bigint = ((key.k >> 32) & 4294967295)
           AND l.objid::bigint = (key.k & 4294967295)
       )
       SELECT count(*)::int AS n FROM pg_locks l
       WHERE l.locktype = 'advisory' AND l.pid IN (SELECT pid FROM holder)`,
      [`${target.organizationId}:${target.objectId}`],
    );
    return Number(rows[0]?.n ?? 0);
  };

  test("B27b one workspace's column-only bulk updates take only its share of the managed pool", async () => {
    const busy = await createTestWorkspace("Busy columns");
    try {
      await ensureWorkspace(busy.organizationId);
      const people = await getObject(busy.workspace, "people");
      const name = people.attributes.find((row) => row.slug === "name")?.id ?? "";
      const rows = await app().unsafe(
        `INSERT INTO ${quoteIdent(managedSchemaName(busy.organizationId))}.people (name)
         SELECT 'Bulk ' || i FROM generate_series(1, 500) AS i RETURNING id::text AS id`,
      );
      const ids = rows.map((row) => String(row.id));
      // Columns only: each spends its time in the source (500 UPDATEs on a managed connection),
      // little in bookkeeping, so without a share they would hold every managed connection.
      const theirs = Promise.all(
        Array.from({ length: 8 }, (_, round) =>
          timed(
            updateRecords(busy.workspace, {
              object: "people",
              updates: ids.map((recordId) => ({ recordId, values: { [name]: `Bulk ${round}` } })),
            }),
          ),
        ),
      );
      await sleep(500);
      const recordId = await newRecord(managed, "Elsewhere");
      const [mine, read] = await Promise.all([
        timed(
          updateRecord(managed.workspace, {
            object: "people",
            recordId,
            values: { [managed.nameId]: "Not held up" },
          }),
        ),
        timed(getRecords(managed.workspace, { object: "people", recordIds: [recordId] })),
      ]);
      const outcomes = await theirs;
      assert.equal(mine.error, null, String(mine.error));
      assert.ok(mine.ms < 500, `another workspace's managed update took ${mine.ms} ms`);
      assert.equal(read.error, null, String(read.error));
      assert.ok(read.ms < 500, `another workspace's managed read took ${read.ms} ms`);
      for (const outcome of outcomes) {
        assert.equal(outcome.error, null, String(outcome.error));
      }
    } finally {
      await busy.remove();
    }
  });

  test("B28 bulk writes hold at most 65 advisory locks, and opposite orders don't deadlock", async () => {
    /** The most advisory locks a bulk write of `size` records held at once. */
    const mostLocks = async (size: number) => {
      const ids = Array.from({ length: size }, (_, index) => String(BULK_IDS_FROM + index));
      let most = 0;
      await withAppTrigger(
        "record_event",
        connected.organizationId,
        "PERFORM pg_sleep(0.002);",
        async () => {
          const write = updateRecords(connected.workspace, {
            object: "people",
            updates: ids.map((recordId) => ({
              recordId,
              values: { [connected.noteId]: `n${size}` },
            })),
          });
          for (let poll = 0; poll < 100; poll += 1) {
            most = Math.max(most, await advisoryLocksOf(connected));
            await sleep(5);
          }
          await write;
        },
      );
      return most;
    };
    assert.equal(await mostLocks(64), 65, "the object's key and one per record");
    assert.equal(await mostLocks(500), 1, "the object's key alone");

    const ids = Array.from({ length: 500 }, (_, index) => String(BULK_IDS_FROM + index));
    const [forward, backward] = await Promise.all([
      timed(
        updateRecords(connected.workspace, {
          object: "people",
          updates: ids.map((recordId) => ({
            recordId,
            values: { [connected.nameId]: "Forward", [connected.noteId]: "forward" },
          })),
        }),
      ),
      timed(
        updateRecords(connected.workspace, {
          object: "people",
          updates: ids.toReversed().map((recordId) => ({
            recordId,
            values: { [connected.nameId]: "Backward", [connected.noteId]: "backward" },
          })),
        }),
      ),
    ]);
    assert.equal(forward.error, null, String(forward.error));
    assert.equal(backward.error, null, String(backward.error));
    assert.equal(forward.value?.warning, undefined);
    assert.equal(backward.value?.warning, undefined);
  });

  test("B29 two deletes of one record book one deleted event; a create landing between them keeps its cells", async () => {
    const id = (await idAttribute()) ?? "";
    await both("210", "old");
    const announced: string[][] = [];
    const stop = onWorkspaceEvent((event) => {
      if (
        event.name === "record.deleted" &&
        event.workspace.organizationId === connected.organizationId
      ) {
        announced.push(event.payload.recordIds);
      }
    });
    try {
      // The first delete's COMMIT is slow: the second waits for its row lock, and the create's
      // INSERT for its key. The create books before the first delete does.
      const blockDeletes = await createSwitch(true);
      try {
        await withAppTrigger(
          "record_event",
          connected.organizationId,
          `IF NEW.kind = 'deleted' AND NEW.record_id = '210' AND ${blockDeletes.on} THEN ${REFUSE} END IF;`,
          async () => {
            proxy.addRule({
              action: { kind: "delay", ms: 1500 },
              inTransaction: /DELETE FROM/u,
              match: COMMIT,
              once: true,
            });
            const first = timed(
              deleteRecords(connected.workspace, { object: "people", recordIds: ["210"] }),
            );
            await sleep(200);
            const second = timed(
              deleteRecords(connected.workspace, { object: "people", recordIds: ["210"] }),
            );
            await sleep(200);
            const created = await timed(
              createRecord(connected.workspace, {
                object: "people",
                values: { [connected.nameId]: "Between", [connected.noteId]: "between", [id]: 210 },
              }),
            );
            assert.equal(created.error, null, String(created.error));
            assert.equal(created.value?.warning, undefined);
            await blockDeletes.set(false);
            const outcomes = await Promise.all([first, second]);
            assert.deepEqual(
              outcomes.map((outcome) => outcome.error ?? outcome.value),
              [{ deleted: 1 }, { deleted: 0 }],
            );
          },
        );
      } finally {
        await blockDeletes.drop();
      }
      await sleep(100);
    } finally {
      stop();
    }
    assert.deepEqual(announced, [["210"]]);
    assert.equal(await nameIn(connected, "210"), "Between");
    assert.deepEqual(await valuesOf(connected.objectId, "210"), ["between"]);
    const kinds = await kindsOf(connected.objectId, "210");
    assert.equal(kinds.filter((kind) => kind === "deleted").length, 1);
  });

  test("B30 an id over 2048 bytes is refused before the source is called; an insert without an id rolls back", async () => {
    // A text key: the id is a valid key value, refused only for its length.
    const keyedObject = await getObject(connected.workspace, "keyed");
    const keyedName = keyedObject.attributes.find((row) => row.columnName === "name")?.id ?? "";
    const keyedNote = await noteAttribute(connected.workspace, keyedObject.object.id);
    const long = "é".repeat(1025);
    let statements = 0;
    proxy.addRule({
      action: { kind: "observe" },
      match: /[\s\S]/u,
      onFire: () => {
        statements += 1;
      },
    });
    await assert.rejects(
      updateRecord(connected.workspace, {
        object: "keyed",
        recordId: long,
        values: { [keyedName]: "x" },
      }),
      hasCode("BAD_REQUEST"),
    );
    await assert.rejects(
      deleteRecords(connected.workspace, { object: "keyed", recordIds: [long] }),
      hasCode("BAD_REQUEST"),
    );
    await assert.rejects(
      setRecordCells(connected.workspace, {
        cells: [{ attributeId: keyedNote, recordId: long, status: "done", value: "x" }],
        object: "keyed",
      }),
      hasCode("BAD_REQUEST"),
    );
    assert.equal(statements, 0, "the source was never called");
    proxy.clearRules();

    const keyed = await getObject(connected.workspace, "keyed");
    const name = keyed.attributes.find((row) => row.columnName === "name")?.id ?? "";
    await assert.rejects(
      createRecord(connected.workspace, { object: "keyed", values: { [name]: "lose the key" } }),
      hasCode("BAD_GATEWAY"),
    );
    const rows = await connected.source(`SELECT id FROM ${fixture.S}.keyed_base ORDER BY id`);
    assert.deepEqual(
      rows.map((row) => row.id),
      ["k1"],
      "the row rolled back",
    );
    const events = await db
      .select()
      .from(recordEvent)
      .where(eq(recordEvent.objectId, keyed.object.id));
    assert.deepEqual(events, []);
  });

  test("B31 a source transaction whose connection is lost between a statement's two halves is ended at once", async () => {
    const recordId = await newRecord(connected, "Half-open");
    let port = 0;
    // postgres.js sends the UPDATE in two halves: its text, then (once the server described it)
    // its values. Our side is cut right before the second: the backend waits for it with the row
    // locked, neither idle nor running a statement, so none of its timeouts ends it.
    proxy.addRule({
      action: { kind: "killClient" },
      inTransaction: /UPDATE "[^"]+"\."people" SET/u,
      match: /^B/u,
      onFire: (connection) => {
        port = connection.upstream.localPort ?? 0;
      },
      once: true,
    });
    const outcome = await timed(
      updateRecord(connected.workspace, {
        object: "people",
        recordId,
        values: { [connected.nameId]: "Lost" },
      }),
    );
    assert.ok(port > 0, "the cut fired");
    const orphans = await fixture.customer.unsafe(
      "SELECT pid FROM pg_stat_activity WHERE client_port = $1 AND client_addr IS NOT NULL",
      [port],
    );
    // The customer's own update of the row doesn't wait for it.
    const own = await timed(
      fixture.customer.begin(async (tx) => {
        await tx.unsafe("SET LOCAL lock_timeout = '1s'");
        await tx.unsafe(`UPDATE ${fixture.S}.people SET name = 'By the customer' WHERE id = $1`, [
          Number(recordId),
        ]);
      }),
    );
    // Clean up after a regression (the orphan would block dropping the fixture's schema).
    await fixture.customer.unsafe(
      "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE client_port = $1 AND client_addr IS NOT NULL",
      [port],
    );
    assert.ok(outcome.error, "the write failed: its connection was lost before COMMIT");
    assert.equal(orphans.length, 0, "the orphan was ended");
    assert.equal(own.error, null, String(own.error));
    assert.equal(await nameIn(connected, recordId), "By the customer");
  });

  test("B32 an attempt abandoned during its last statement never commits: a timed-out write leaves nothing", async () => {
    const [first, second] = [
      await newRecord(connected, "Abandoned 1"),
      await newRecord(connected, "Abandoned 2"),
    ];
    const cellsOfNotes = async () => {
      const cells = await db
        .select({ recordId: recordValue.recordId, status: recordValue.status })
        .from(recordValue)
        .where(
          and(
            eq(recordValue.objectId, connected.objectId),
            eq(recordValue.attributeId, connected.noteId),
          ),
        )
        .orderBy(asc(recordValue.recordId));
      return cells.filter((cell) => cell.recordId === first || cell.recordId === second);
    };
    await setRecordCells(connected.workspace, {
      cells: [first, second].map((recordId) => ({
        attributeId: connected.noteId,
        recordId,
        status: "running" as const,
      })),
      object: connected.slug,
    });
    const running = await cellsOfNotes();
    // Each "failed" row takes 2.9 s to write (under the statement timeout). The two cells differ
    // in whether provenance is kept, so they go in two upserts: the attempt's 5 s deadline fires
    // during the second, its last statement before COMMIT. A status-only write gets one attempt.
    const outcome = await withAppTrigger(
      "record_value",
      connected.organizationId,
      "IF NEW.status = 'failed' THEN PERFORM pg_sleep(2.9); END IF;",
      async () => {
        const write = await timed(
          setRecordCells(connected.workspace, {
            cells: [
              {
                attributeId: connected.noteId,
                error: "gave up",
                recordId: first,
                status: "failed",
              },
              {
                attributeId: connected.noteId,
                error: "gave up",
                provenance: null,
                recordId: second,
                status: "failed",
              },
            ],
            object: connected.slug,
          }),
        );
        // Long enough for the second upsert to finish, were the attempt still going.
        await sleep(2000);
        return write;
      },
    );
    assert.ok(outcome.error && hasCode("GATEWAY_TIMEOUT")(outcome.error), String(outcome.error));
    assert.ok(outcome.ms < 6000, `failed after ${outcome.ms} ms`);
    assert.deepEqual(await cellsOfNotes(), running, "what the caller was told failed didn't land");
  });

  test("B33 a write setting more than 10,000 overlay cells is refused before anything is written", async () => {
    const recordId = await newRecord(managed, "Many cells", "kept");
    const values = await valuesOf(managed.objectId, recordId);
    const events = await eventsOf(managed.objectId, recordId);
    const tooMany = 10_001;
    // A plugin's cell write has no other limit on its size.
    await assert.rejects(
      setRecordCells(managed.workspace, {
        cells: Array.from({ length: tooMany }, (_, index) => ({
          attributeId: managed.noteId,
          recordId: index === 0 ? recordId : String(1_000_000 + index),
          status: "done" as const,
          value: `cell ${index}`,
        })),
        object: managed.slug,
      }),
      (error: Error) => hasCode("BAD_REQUEST")(error) && /at most 10,000/u.test(error.message),
    );
    // Nor do many updates in one call (the API takes 500 records, each with any number of
    // fields): counted before the source is touched.
    await assert.rejects(
      updateRecords(managed.workspace, {
        object: managed.slug,
        updates: Array.from({ length: tooMany }, (_, index) => ({
          recordId,
          values: { [managed.nameId]: `Name ${index}`, [managed.noteId]: `note ${index}` },
        })),
      }),
      hasCode("BAD_REQUEST"),
    );
    assert.equal(await nameIn(managed, recordId), "Many cells");
    assert.deepEqual(await valuesOf(managed.objectId, recordId), values);
    assert.deepEqual(await eventsOf(managed.objectId, recordId), events);
  });

  test("B34 a run releasing its cells (onlyIfStatus) while another marks them queued: no deadlock", async () => {
    const recordIds = [
      await newRecord(managed, "Release A"),
      await newRecord(managed, "Release B"),
    ].toSorted();
    const [first = "", second = ""] = recordIds;
    // The first run holds both cells; the second's row is stored first.
    for (const recordId of [second, first]) {
      await setRecordCells(managed.workspace, {
        cells: [{ attributeId: managed.noteId, recordId, status: "running" }],
        object: managed.slug,
      });
    }
    // Our database is slow on the second row: the queue write's upsert has locked the first row
    // and not yet the second when the release (which names them the other way round) starts.
    const outcome = await withAppTrigger(
      "record_value",
      managed.organizationId,
      `IF NEW.record_id = '${second}' AND NEW.status = 'queued' THEN PERFORM pg_sleep(1.0); END IF;`,
      async () => {
        // Another run marks both cells queued (status-only: one attempt).
        const queue = timed(
          setRecordCells(managed.workspace, {
            cells: [first, second].map((recordId) => ({
              attributeId: managed.noteId,
              recordId,
              status: "queued" as const,
            })),
            object: managed.slug,
          }),
        );
        await sleep(200);
        // The first run is cancelled: it releases its cells, only where still queued or running.
        const release = timed(
          setRecordCells(managed.workspace, {
            cells: [second, first].map((recordId) => ({
              attributeId: managed.noteId,
              error: null,
              recordId,
              status: "idle" as const,
            })),
            object: managed.slug,
            onlyIfStatus: ["queued", "running"],
          }),
        );
        return { queue: await queue, release: await release };
      },
    );
    assert.equal(outcome.queue.error, null, String(outcome.queue.error));
    assert.equal(outcome.release.error, null, String(outcome.release.error));
    // The release waited for the queue write, then released both (they were queued).
    const { noteId, objectId } = managed;
    const notes = await Promise.all(
      recordIds.map(async (recordId) => {
        const cells = await cellsOf(objectId, recordId);
        return cells.filter((cell) => cell.attributeId === noteId).map((cell) => cell.status);
      }),
    );
    assert.deepEqual(notes, [["idle"], ["idle"]]);
  });

  /**
   * Writes without a source part (an AI fill, `setCells`, and a user's update of a stored field)
   * racing a delete of their records: each takes its floor and looks its record up, then our
   * database refuses its value until the delete committed in the source, so it books after.
   * The delete books before the writes, or (refused meanwhile) after them.
   */
  const raceOverlayWithDelete = async (target: Target, deleteBooksFirst: boolean) => {
    const filled = await newRecord(target, "Filled", "before");
    const typed = await newRecord(target, "Typed", "before");
    const held = await createSwitch(true);
    const deleteHeld = await createSwitch(!deleteBooksFirst);
    const fillRefused = await createCounter();
    const typeRefused = await createCounter();
    try {
      const outcomes = await withAppTrigger(
        "record_value",
        target.organizationId,
        `IF NEW.value = '"AI answer"'::jsonb AND ${held.on} THEN PERFORM ${fillRefused.first}; ${REFUSE} END IF;
         IF NEW.value = '"typed"'::jsonb AND ${held.on} THEN PERFORM ${typeRefused.first}; ${REFUSE} END IF;`,
        () =>
          withAppTrigger(
            "record_event",
            target.organizationId,
            `IF NEW.kind = 'deleted' AND ${deleteHeld.on} THEN ${REFUSE} END IF;`,
            async () => {
              const fill = timed(
                setRecordCells(target.workspace, {
                  cells: [
                    {
                      attributeId: target.noteId,
                      recordId: filled,
                      status: "done",
                      value: "AI answer",
                    },
                  ],
                  object: target.slug,
                }),
              );
              const type = timed(
                updateRecord(target.workspace, {
                  object: target.slug,
                  recordId: typed,
                  values: { [target.noteId]: "typed" },
                }),
              );
              await until(
                async () => (await fillRefused.count()) > 0 && (await typeRefused.count()) > 0,
                "both writes looked their records up and are booking",
              );
              const removed = timed(
                deleteRecords(target.workspace, {
                  object: target.slug,
                  recordIds: [filled, typed],
                }),
              );
              if (deleteBooksFirst) {
                const deleted = await removed;
                assert.equal(deleted.error, null);
                await held.set(false);
                return { fill: await fill, removed: deleted, type: await type };
              }
              await until(
                async () =>
                  (await nameIn(target, filled)) === null && (await nameIn(target, typed)) === null,
                "the delete committed in the source",
              );
              await held.set(false);
              const written = { fill: await fill, type: await type };
              await deleteHeld.set(false);
              return { ...written, removed: await removed };
            },
          ),
      );
      return { filled, outcomes, typed };
    } finally {
      await Promise.all([held.drop(), deleteHeld.drop(), fillRefused.drop(), typeRefused.drop()]);
    }
  };

  test("B35 writes of stored fields racing a delete of their records leave nothing under the deleted ids", async () => {
    for (const target of targets) {
      // The delete books first: the fill keeps nothing (setCells drops cells of records that are
      // gone) and the update fails NOT_FOUND, as its source part would have. Nothing follows
      // "deleted" on either timeline.
      const first = await raceOverlayWithDelete(target, true);
      assert.deepEqual(first.outcomes.removed.value, { deleted: 2 }, target.kind);
      assert.equal(first.outcomes.fill.error, null, `${target.kind}: ${first.outcomes.fill.error}`);
      assert.ok(
        first.outcomes.type.error && hasCode("NOT_FOUND")(first.outcomes.type.error),
        `${target.kind}: ${first.outcomes.type.error}`,
      );
      for (const recordId of [first.filled, first.typed]) {
        assert.deepEqual(await cellsOf(target.objectId, recordId), [], target.kind);
        assert.deepEqual(
          await kindsOf(target.objectId, recordId),
          ["created", "deleted"],
          target.kind,
        );
      }
      // The delete books after them: both booked their values (their records were there when
      // they looked), and the delete then removes them with their events, since the writes
      // began before it: again nothing follows "deleted".
      const second = await raceOverlayWithDelete(target, false);
      assert.deepEqual(second.outcomes.removed.value, { deleted: 2 }, target.kind);
      assert.equal(
        second.outcomes.fill.error,
        null,
        `${target.kind}: ${second.outcomes.fill.error}`,
      );
      assert.equal(
        second.outcomes.type.error,
        null,
        `${target.kind}: ${second.outcomes.type.error}`,
      );
      for (const recordId of [second.filled, second.typed]) {
        assert.deepEqual(await cellsOf(target.objectId, recordId), [], target.kind);
        assert.deepEqual(
          await kindsOf(target.objectId, recordId),
          ["created", "deleted"],
          target.kind,
        );
      }
    }
  });

  test("B36 a comment is dated when it takes its seq: times follow seq even when its insert waits", async () => {
    const recordId = await newRecord(managed, "Commented");
    // Inserts into record_event wait while it is locked. The comment's insert waits first, then a
    // write takes its seq (in its source transaction) and its booking waits too. The comment, its
    // seq taken before the write's, must be dated before it: not when its insert started (which
    // would date it before a write listed above it, had its seq been taken after).
    const holder = postgres(process.env.TEST_POSTGRES_URL ?? "", { max: 2, onnotice: () => null });
    /** Sessions waiting to insert into record_event. */
    const waiting = async () => {
      const [row] = await holder.unsafe(
        `SELECT count(*)::int AS n FROM pg_stat_activity
         WHERE wait_event_type = 'Lock' AND query ILIKE 'insert into "record_event"%'`,
      );
      return Number(row?.n ?? 0);
    };
    try {
      const reserved = await holder.reserve();
      try {
        await reserved.unsafe("BEGIN");
        await reserved.unsafe("LOCK TABLE public.record_event IN SHARE MODE");
        const commenting = timed(
          commentOnRecord(managed.workspace, { message: "hello", object: "people", recordId }),
        );
        await until(async () => (await waiting()) === 1, "the comment waits to insert");
        const writing = timed(
          updateRecord(managed.workspace, {
            object: "people",
            recordId,
            values: { [managed.nameId]: "Renamed" },
          }),
        );
        await until(async () => (await waiting()) === 2, "the write waits to book");
        await reserved.unsafe("COMMIT");
        const commented = await commenting;
        const written = await writing;
        assert.equal(commented.error, null, String(commented.error));
        assert.equal(written.value?.warning, undefined);
      } finally {
        reserved.release();
      }
    } finally {
      await holder.end();
    }
    const events = await eventsOf(managed.objectId, recordId);
    for (const [index, event] of events.entries()) {
      const previous = events[index - 1];
      assert.ok(
        !previous || previous.createdAt <= event.createdAt,
        `seq ${event.seq} (${event.kind}) is dated before seq ${previous?.seq} (${previous?.kind})`,
      );
    }
    assert.deepEqual(
      events.map((event) => event.kind),
      ["created", "comment", "updated"],
      "the comment took its seq first",
    );
  });
});
