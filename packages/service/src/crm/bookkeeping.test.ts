// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { after, afterEach, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { ORPCError } from "@orpc/server";
import type { CellWrite } from "@repo/contract/crm/value-schema";
import { and, eq, isNotNull, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import {
  attribute,
  crmObject,
  recordEvent,
  recordValue,
  recordWriteIntent,
} from "@repo/db/drizzle-schema";
import { organization } from "@repo/db/drizzle-schema-auth";
import postgres from "postgres";
import { z } from "zod";

import { managedSchemaName } from "../datasource/managed/schema-manager";
import { MANAGED_POOL_SIZE, getManagedPool } from "../datasource/postgres/pool-cache";
import { quoteIdent } from "../datasource/postgres/sql";
import { onWorkspaceEvent } from "../plugins/events";
import type { ConnectedFixture } from "../testing/connected-source";
import { createConnectedFixture, customerDatabaseUrl } from "../testing/connected-source";
import { REFUSE, REFUSE_FOR_GOOD, withAppTrigger } from "../testing/app-trigger";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import type { PgProxy } from "../testing/pg-proxy";
import { COMMIT, startPgProxy, targetOf } from "../testing/pg-proxy";
import type { TestWorkspace } from "../testing/workspace-fixture";
import {
  cellsOf,
  createCounter,
  createSwitch,
  dropIntents,
  eventsOf,
  intentsOf,
  kindsOf,
} from "../testing/record-state";
import { timed, until } from "../testing/timing";
import {
  bootstrapTestWorkspace,
  closeTestPools,
  createTestWorkspace,
} from "../testing/workspace-fixture";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { MANAGED_SHARE_PER_WORKSPACE } from "../datasource/kinds/managed";
import { deleteAttribute } from "./attributes";
import { BOOKKEEPING_BUDGET_MS, isRetryable, runBookkeeping } from "./bookkeeping";
import { createdPlan, deletedPlan, enrichedPlan, updatedPlan } from "./bookkeeping-plan";
import { sweepIntents } from "./bookkeeping-recovery";
import { createObject, deleteObject, getObject, updateObject } from "./objects";
import {
  commentOnRecord,
  deleteRecords,
  getRecords,
  listRecordEvents,
  setRecordCells,
  updateRecord,
  updateRecords,
} from "./records";
import { recentActivity } from "./activity";
import { createRecord, overlayAttribute, readBackOf } from "../testing/records";

/**
 * Record writes and their bookkeeping (`bookkeeping.ts`), through the record service, against
 * real Postgres: our database (the test database) and a customer's (TEST_DATASOURCE_URL) behind
 * a proxy that delays or cuts what passes. Faults in our database come from triggers on
 * `record_event` / `record_value` (limited to one workspace: other suites share the tables),
 * which refuse, sleep or wait; orders come from switches the test flips, or from booking plans
 * directly in a chosen order. The numbers (B1…) are the test plan's.
 */

/** B28's bulk writes use records from this id on: no other test touches them. */
const BULK_IDS_FROM = 301;

/** A pool on our database, for setup and ground truth. */
const app = () => getManagedPool();

const hex = () => randomBytes(4).toString("hex");

/** The details bookkeeping logs with a failure: the write's id and `seq`. */
const loggedDetails = z.object({ seq: z.number(), writeId: z.uuid() });

/** A record's overlay cell values, by attribute. */
const valuesOf = async (objectId: string, recordId: string) => {
  const cells = await cellsOf(objectId, recordId);
  return cells.map((cell) => cell.value);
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

const warningOf = (
  code: "RECORDING_DELAYED" | "VALUES_NOT_KEPT",
  message: string,
  recordIds: string[],
  attributeIds: string[],
) => ({ attributeIds, code, message, recordIds });

/** The note of a write whose bookkeeping is left to the recovery sweep. */
const recordedLater = (target: Target, recordIds: string[], attributeIds: string[]) =>
  warningOf(
    "RECORDING_DELAYED",
    attributeIds.length > 0
      ? `Saved to ${target.sourceName}. Its activity and field values are still being recorded: they appear once this workspace is next used, a minute from now at the earliest. The record returned here doesn't show them yet.`
      : `Saved to ${target.sourceName}. Its activity is still being recorded: it appears once this workspace is next used, a minute from now at the earliest.`,
    recordIds,
    attributeIds,
  );

const deletedRecordedLater = (target: Target, recordIds: string[]) =>
  warningOf(
    "RECORDING_DELAYED",
    `Deleted from ${target.sourceName}. The deletion appears in its activity once this workspace is next used, a minute from now at the earliest.`,
    recordIds,
    [],
  );

/** Sets record `recordId`'s note to `value` (an update of a field we store only). */
const setNote = (target: Target, recordId: string, value: string) =>
  updateRecord(target.workspace, {
    object: target.slug,
    recordId,
    values: { [target.noteId]: value },
  });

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
    const started = Date.now();
    const write = timed(
      updateRecord(target.workspace, {
        object: target.slug,
        recordId,
        values: { [target.nameId]: "Unlocked", [target.noteId]: "after" },
      }),
    );
    // The source commits at once: nothing of ours that the lock holds up comes before it.
    await until(
      async () => (await nameIn(target, recordId)) === "Unlocked",
      "the source committed while our row is locked",
    );
    await sleep(holdMs - (Date.now() - started));
    await holder.unsafe("COMMIT");
    return { outcome: await write, recordId };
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

/** A `seq` taken now, as a write takes it at its proof. */
const seqNow = async () => {
  const [taken] = await db.execute(
    sql`SELECT nextval('public.record_write_seq')::int AS seq, now()::text AS at`,
  );
  return z.object({ at: z.string(), seq: z.number() }).parse(taken);
};

/** Books `plan` (a write of managed people) at `seq`, as a write taking it then would. */
const bookAt = async (seq: { at: string; seq: number }, plan: ReturnType<typeof updatedPlan>) => {
  const outcome = await runBookkeeping(
    { ...plan, seq },
    { budgetMs: BOOKKEEPING_BUDGET_MS, label: "test" },
  );
  assert.equal(outcome.ok, true);
};

describe("which failed attempts are retried", { skip: dbSuiteSkip }, () => {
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

describe("record bookkeeping", { skip: dbSuiteSkip }, () => {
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
      noteId: await overlayAttribute(fixture.owner.workspace, people.object.id),
      objectId: people.object.id,
      organizationId: fixture.owner.organizationId,
      slug: "people",
      source: (text, params = []) => fixture.customer.unsafe(text, params),
      sourceName: source?.name ?? "",
      table: `${fixture.S}.people`,
      workspace: fixture.owner.workspace,
    };
    owner = await createTestWorkspace("Bookkeeping");
    await bootstrapTestWorkspace(owner.organizationId);
    const managedPeople = await getObject(owner.workspace, "people");
    managed = {
      kind: "managed",
      nameId: managedPeople.attributes.find((row) => row.slug === "name")?.id ?? "",
      noteId: await overlayAttribute(owner.workspace, managedPeople.object.id),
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
      note: await overlayAttribute(fixture.owner.workspace, contactsObject.object.id),
      objectId: contactsObject.object.id,
    });
    for (const view of ["tags", "keyed"]) {
      const { object } = await getObject(fixture.owner.workspace, view);
      await updateObject(fixture.owner.workspace, { object: object.id, primaryKey: ["id"] });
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
    assert.equal(readBackOf(record).values[contacts.note], null);
    assert.deepEqual(await kindsOf(contacts.objectId, "500"), ["created"]);
  });

  test("B5/B18 bookkeeping refused until the budget: writes with a source part warn, overlay-only ones fail", async (t) => {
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
    const warn = t.mock.method(console, "warn", () => null);
    const error = t.mock.method(console, "error", () => null);
    const outcomes = await Promise.all(setups.map(run));
    const warnings = warn.mock.calls.map((call) => call.arguments);
    const logged = warnings.map(([first]) => String(first));
    const details = warnings.flatMap(([, second]) => {
      const parsed = loggedDetails.safeParse(second);
      return parsed.success ? [parsed.data] : [];
    });
    const failures = error.mock.calls.map((call) => String(call.arguments[0]));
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
      assert.deepEqual(created.value?.warning, recordedLater(target, [createdId], [target.noteId]));
      assert.deepEqual(updated.value?.warning, recordedLater(target, [r1], [target.noteId]));
      assert.deepEqual(
        updatedMany.value?.warning,
        recordedLater(target, [r2, r3], [target.noteId]),
      );
      assert.deepEqual(deleted.value, { deleted: 1, warning: deletedRecordedLater(target, [r4]) });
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
    // One log per write: a warning, with its id and seq, for each of the eight with a source part
    // (they keep their intent), and the failure of each overlay-only one (`write-failures.ts`).
    assert.equal(
      logged.filter((line) => line.includes("its bookkeeping is left to the recovery sweep"))
        .length,
      8,
    );
    assert.equal(logged.length, 8, logged.join("\n"));
    assert.equal(new Set(details.map((detail) => detail.writeId)).size, 8);
    assert.equal(new Set(details.map((detail) => detail.seq)).size, 8, "a seq each");
    assert.deepEqual(
      failures.filter((line) => line.startsWith("[records] update of")).toSorted(),
      targets
        .map((target) => `[records] update of "People (${target.objectId})" failed (503)`)
        .toSorted(),
    );
    for (const { target } of setups) {
      const intents = await intentsOf(target.objectId);
      assert.equal(intents.length, 4, `${target.kind}: the source writes' intents stay`);
      await dropIntents(target.objectId);
    }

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
      assert.deepEqual(outcome.value?.warning, recordedLater(target, [recordId], []));
      await dropIntents(target.objectId);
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
        recordedLater(target, [recordIds[index] ?? ""], [target.noteId]),
      );
      await dropIntents(target.objectId);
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
        assert.equal(result.outcome.error, null);
      }
      assert.equal(released.outcome.value?.warning, undefined);
      assert.deepEqual(await valuesOf(target.objectId, released.recordId), ["after"]);
      assert.deepEqual(
        held.outcome.value?.warning,
        recordedLater(target, [held.recordId], [target.noteId]),
      );
      assert.deepEqual(await valuesOf(target.objectId, held.recordId), ["before"]);
      await dropIntents(target.objectId);
    }
  });

  test("B9 a slow source COMMIT holds nothing of ours, and the bookkeeping lands after it", async () => {
    const ids = Array.from({ length: 12 }, (_, index) => String(101 + index));
    let held = 0;
    proxy.addRule({
      action: { kind: "delay", ms: 4000 },
      inTransaction: /UPDATE/u,
      match: COMMIT,
      onFire: () => {
        held += 1;
      },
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
    // The source's pool runs a few at a time: the first ones' COMMITs are held now.
    await until(() => held > 0, "a write's COMMIT is held");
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

  /**
   * A record's events as `name:before->after, note:…`, in timeline order (a superseded value as
   * `note:superseded->after`).
   */
  const timelineOf = async (target: Target, recordId: string) => {
    const events = await eventsOf(target.objectId, recordId);
    return events.map((event) =>
      `${event.kind} ${event.changes
        .map(
          (change) =>
            `${change.attributeId === target.nameId ? "name" : "note"}:${change.superseded === true ? "superseded" : String(change.before)}->${String(change.after)}`,
        )
        .join(", ")}`.trim(),
    );
  };

  /** Waits until every announcement of a record's events was delivered (none is marked still). */
  const allAnnounced = (target: Target, recordId: string) =>
    until(async () => {
      const marked = await db
        .select({ id: recordEvent.id })
        .from(recordEvent)
        .where(
          and(
            eq(recordEvent.objectId, target.objectId),
            eq(recordEvent.recordId, recordId),
            isNotNull(recordEvent.announceAt),
          ),
        );
      return marked.length === 0;
    }, `every announcement of ${recordId} was delivered`);

  test("B11 with every COMMIT slow, the later write's note stands and its event shows the earlier one's", async () => {
    await connected.source(`UPDATE ${connected.table} SET name = 'Orig' WHERE id = 201`);
    let held = 0;
    proxy.addRule({
      action: { kind: "delay", ms: 4000 },
      inTransaction: /UPDATE/u,
      match: COMMIT,
      onFire: () => {
        held += 1;
      },
    });
    const a = timed(both("201", "A"));
    await until(() => held === 1, "A's COMMIT is held");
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

  test("B12 a later write booking first, while the earlier one's booking fails, keeps its note", async () => {
    await connected.source(`UPDATE ${connected.table} SET name = 'Orig' WHERE id = 202`);
    const blockA = await createSwitch(true);
    try {
      await withAppTrigger(
        "record_event",
        connected.organizationId,
        // A's bookings (its event says name → A) are refused until B booked.
        `IF NEW.changes::text LIKE '%"after": "A"%' AND ${blockA.on} THEN ${REFUSE} END IF;`,
        async () => {
          // A's COMMIT is slow enough for B to queue behind A's row lock.
          let held = 0;
          proxy.addRule({
            action: { kind: "delay", ms: 500 },
            inTransaction: /UPDATE/u,
            match: COMMIT,
            onFire: () => {
              held += 1;
            },
            once: true,
          });
          const a = timed(both("202", "A"));
          await until(() => held === 1, "A's COMMIT is held");
          const second = await timed(both("202", "B"));
          assert.equal(second.error, null);
          assert.equal(second.value?.warning, undefined);
          await blockA.set(false);
          const first = await a;
          assert.equal(first.error, null);
          assert.equal(first.value?.warning, undefined);
        },
      );
    } finally {
      await blockA.drop();
    }
    assert.equal(await nameIn(connected, "202"), "B");
    assert.deepEqual(await valuesOf(connected.objectId, "202"), ["B"]);
    // A's event comes first (the source applied it first: its seq is lower); its note, which
    // B's write replaced before anyone saw it, is listed as superseded, out of the note's chain.
    assert.deepEqual(await timelineOf(connected, "202"), [
      "updated name:Orig->A, note:superseded->A",
      "updated name:A->B, note:null->B",
    ]);
  });

  test("B37 an overlay-only update booked after a later one keeps its event, its value superseded; it isn't announced", async () => {
    const recordId = await newRecord(managed, "Superseded", "start");
    const heard: string[] = [];
    const stop = onWorkspaceEvent((event) => {
      if (event.name === "record.updated" && event.payload.recordId === recordId) {
        heard.push(`${event.payload.eventId} ${event.payload.attributeIds.join(",")}`);
      }
    });
    const blockA = await createSwitch(true);
    const refused = await createCounter();
    try {
      await withAppTrigger(
        "record_event",
        managed.organizationId,
        // A's bookings are refused (and retried) until B booked.
        `IF NEW.changes::text LIKE '%"after": "A"%' AND ${blockA.on} THEN ${refused.tick} ${REFUSE} END IF;`,
        async () => {
          // A proves the record (its seq) first; B after it, and books first.
          const a = timed(setNote(managed, recordId, "A"));
          await until(async () => (await refused.count()) > 0, "A's booking was refused");
          const b = await timed(setNote(managed, recordId, "B"));
          assert.equal(b.error, null, String(b.error));
          await blockA.set(false);
          const first = await a;
          assert.equal(first.error, null, String(first.error));
          assert.equal(first.value?.warning, undefined);
        },
      );
    } finally {
      await blockA.drop();
      await refused.drop();
    }
    // Every write has its event, in seq order: A's value never showed, so it is superseded and
    // out of the note's chain (start → B); the note holds B, the highest seq's.
    assert.deepEqual(await timelineOf(managed, recordId), [
      "created name:null->Superseded, note:null->start",
      "updated note:superseded->A",
      "updated note:start->B",
    ]);
    assert.deepEqual(await valuesOf(managed.objectId, recordId), ["B"]);
    // Only B's update changed what the record shows: only it is announced, as its event.
    const [last] = await db
      .select({ id: recordEvent.id })
      .from(recordEvent)
      .where(eq(recordEvent.recordId, recordId))
      .orderBy(sql`${recordEvent.seq} desc`)
      .limit(1);
    try {
      await allAnnounced(managed, recordId);
    } finally {
      stop();
    }
    assert.deepEqual(heard, [`${last?.id ?? ""} ${managed.noteId}`]);
  });

  test("B37b A → B → A, B booked last: every update has its event, the last setting the value it found; none of B's or the last is announced", async () => {
    const recordId = await newRecord(managed, "Toggle", "start");
    const heard: string[] = [];
    const stop = onWorkspaceEvent((event) => {
      if (event.name === "record.updated" && event.payload.recordId === recordId) {
        heard.push(event.payload.attributeIds.join(","));
      }
    });
    await setNote(managed, recordId, "A");
    const blockB = await createSwitch(true);
    const refused = await createCounter();
    try {
      await withAppTrigger(
        "record_event",
        managed.organizationId,
        // B's bookings are refused (and retried) until A, set again after it, booked.
        `IF NEW.changes::text LIKE '%"after": "B"%' AND ${blockB.on} THEN ${refused.tick} ${REFUSE} END IF;`,
        async () => {
          const b = timed(setNote(managed, recordId, "B"));
          await until(async () => (await refused.count()) > 0, "B's booking was refused");
          const again = await timed(setNote(managed, recordId, "A"));
          assert.equal(again.error, null, String(again.error));
          await blockB.set(false);
          const first = await b;
          assert.equal(first.error, null, String(first.error));
        },
      );
    } finally {
      await blockB.drop();
      await refused.drop();
    }
    assert.deepEqual(await timelineOf(managed, recordId), [
      "created name:null->Toggle, note:null->start",
      "updated note:start->A",
      "updated note:superseded->B",
      // In seq order the note went A → B → A: this write changed it, though it booked over A.
      "updated note:A->A",
    ]);
    assert.deepEqual(await valuesOf(managed.objectId, recordId), ["A"]);
    try {
      await allAnnounced(managed, recordId);
    } finally {
      stop();
    }
    // The record showed start → A once: only that is announced.
    assert.deepEqual(heard, [managed.noteId]);
  });

  test("B38 a write that fails on our side is logged once: its write id, kind, object and cause, no values; a refused one isn't", async (t) => {
    const recordId = await newRecord(managed, "Logged", "start");
    const error = t.mock.method(console, "error", () => null);
    const outcome = { failure: new Error("not failed") };
    await withAppTrigger("record_event", managed.organizationId, REFUSE_FOR_GOOD, async () => {
      const written = await timed(
        updateRecord(managed.workspace, {
          object: managed.slug,
          recordId,
          values: { [managed.noteId]: "a value nobody may log" },
        }),
      );
      outcome.failure = written.error ?? outcome.failure;
    });
    await updateRecord(managed.workspace, {
      object: managed.slug,
      recordId: "999999999",
      values: { [managed.noteId]: "missing" },
    }).catch(() => null);
    error.mock.restore();
    const logged = error.mock.calls.map((call) => call.arguments);
    assert.ok(hasCode("SERVICE_UNAVAILABLE")(outcome.failure), String(outcome.failure));
    const lines = logged.filter(([first]) => String(first).startsWith("[records] update of"));
    assert.equal(lines.length, 1, JSON.stringify(logged));
    const [line] = lines;
    assert.ok(line);
    assert.equal(line[0], `[records] update of "People (${managed.objectId})" failed (503)`);
    const details = z
      .object({ cause: z.string(), kind: z.string(), object: z.string(), writeId: z.uuid() })
      .parse(line[1]);
    assert.equal(details.kind, "update");
    assert.equal(details.object, `People (${managed.objectId})`);
    assert.equal(
      details.cause,
      "SERVICE_UNAVAILABLE (503) ← DrizzleQueryError ← PostgresError 22P05",
    );
    assert.doesNotMatch(JSON.stringify(logged), /a value nobody may log/u);
  });

  test("B38b a write failing with an error nothing mapped is logged once, the caller's text escaped, and answers INTERNAL_SERVER_ERROR", async (t) => {
    const error = t.mock.method(console, "error", () => null);
    // Text our database refuses to compare (a NUL): a failure no code maps, with a newline that
    // would start a log line of its own.
    const object = "people\n[records] forged\u0000";
    const created = await timed(createRecord(managed.workspace, { object, values: {} }));
    error.mock.restore();
    const logged = error.mock.calls.map((call) => call.arguments);
    const failure = created.error;
    // An ORPCError: the routes' interceptor (`reportUnexpectedError`) doesn't log it again with
    // the query and its values.
    assert.ok(failure instanceof ORPCError, String(failure));
    assert.equal(failure.code, "INTERNAL_SERVER_ERROR");
    assert.equal(logged.length, 1, JSON.stringify(logged));
    const [line] = logged;
    assert.equal(line?.[0], `[records] create of ${JSON.stringify(object)} failed (500)`);
    assert.doesNotMatch(String(line?.[0]), /\n/u);
  });

  test("B13 an update with a slow COMMIT, then a delete: no cell survives, a reused id inherits nothing", async () => {
    let held = 0;
    proxy.addRule({
      action: { kind: "delay", ms: 3000 },
      inTransaction: /UPDATE/u,
      match: COMMIT,
      onFire: () => {
        held += 1;
      },
      once: true,
    });
    const update = timed(both("203", "secret"));
    await until(() => held === 1, "the update's COMMIT is held");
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
          // The delete is sent first, but its row lock (it locks its rows before it deletes them)
          // reaches the source a second late: the source applies the write first, so the
          // write's seq is the lower one.
          let held = 0;
          proxy.addRule({
            action: { kind: "delay", ms: 1000 },
            match: /FOR UPDATE/u,
            onFire: () => {
              held += 1;
            },
            once: true,
          });
          const removed = timed(
            deleteRecords(connected.workspace, { object: "people", recordIds: [recordId] }),
          );
          await until(() => held === 1, "the delete's row lock is held");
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
                "VALUES_NOT_KEPT",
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
    assert.deepEqual(outcome, { deleted: 1, warning: deletedRecordedLater(connected, ["204"]) });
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
    assert.equal(readBackOf(reborn.record).values[connected.noteId], null);
    assert.deepEqual(await cellsOf(connected.objectId, "204"), []);
    await dropIntents(connected.objectId);
  });

  test("B15/G5 a create racing a delete of its id: they serialize on the object's key, in seq order", async () => {
    const id = (await idAttribute()) ?? "";
    // Sent after the delete, before its COMMIT: the create waits for the delete on the object's
    // key, so the source applies it after the delete and its seq is the higher one (a create of
    // a new row: it clears what the deleted record left). It books after the delete, then before.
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
            let held = 0;
            proxy.addRule({
              action: { kind: "delay", ms: 1500 },
              inTransaction: /DELETE FROM/u,
              match: COMMIT,
              onFire: () => {
                held += 1;
              },
              once: true,
            });
            const removed = timed(
              deleteRecords(connected.workspace, { object: "people", recordIds: [recordId] }),
            );
            await until(() => held === 1, "the delete's COMMIT is held");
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

    // G5/G6: an explicit-id create that takes the object's key before a delete of its id (its
    // check for a row with the id, under the key it took exclusively in its first statement,
    // reaches the source late): the id names a live record, so the create is CONFLICT and
    // changes nothing (no upsert, no second row), and the delete, which waited for it, goes on.
    await both("207", "old");
    let checkHeld = 0;
    proxy.addRule({
      action: { kind: "delay", ms: 1000 },
      inTransaction: /pg_advisory_xact_lock\(/u,
      match: /SELECT [\s\S]* FROM [\s\S]*\."people" WHERE /u,
      onFire: () => {
        checkHeld += 1;
      },
      once: true,
    });
    const created = timed(
      createRecord(connected.workspace, {
        object: "people",
        values: { [connected.nameId]: "Racer", [connected.noteId]: "racer", [id]: 207 },
      }),
    );
    await until(() => checkHeld === 1, "the create's check is held, under the object's key");
    const removed = await deleteRecords(connected.workspace, {
      object: "people",
      recordIds: ["207"],
    });
    assert.deepEqual(removed, { deleted: 1 });
    const outcome = await created;
    assert.ok(outcome.error && hasCode("CONFLICT")(outcome.error), String(outcome.error));
    assert.equal(outcome.error.message, "A person with id 207 already exists.");
    assert.equal(await nameIn(connected, "207"), null, "the delete went through");
    assert.deepEqual(await cellsOf(connected.objectId, "207"), []);
    const kinds = await kindsOf(connected.objectId, "207");
    assert.equal(kinds.at(-1), "deleted");
    assert.equal(kinds.includes("created"), false);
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
          await until(
            async () => (await nameIn(connected, "208")) === null,
            "the delete committed",
          );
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

  test("B17 cell writes against a user's write: seq order wins, whichever books last", async () => {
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

    // Writes without a source part take their seq when they prove their record: the AI's write,
    // proved first but booked last, has the lower seq, so it doesn't land over the user's; its
    // enrichment is listed, before the user's edit, as superseded (the cell never held its value).
    const blockEnrichment = await createSwitch(true);
    try {
      await withAppTrigger(
        "record_value",
        managed.organizationId,
        `IF NEW.value = '"AI again"'::jsonb AND ${blockEnrichment.on} THEN ${REFUSE} END IF;`,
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
    assert.deepEqual(await noteOf(), ["done", "User again"]);
    const events = await eventsOf(managed.objectId, recordId);
    assert.deepEqual(
      events.map((event) => [event.kind, event.changes.map((change) => change.after)]),
      [
        ["created", ["Enriched"]],
        ["enriched", ["AI"]],
        ["updated", ["User"]],
        ["enriched", ["AI again"]],
        ["updated", ["User again"]],
      ],
    );
    assert.equal(events[3]?.changes[0]?.superseded, true);

    // A write with a source part took its seq in its source transaction. Booked after a write
    // with a higher seq set the note, it leaves the note be, and lists its note as superseded.
    const [taken] = await db.execute(
      sql`SELECT nextval('public.record_write_seq')::int AS seq, now()::text AS at`,
    );
    const seq = z.object({ at: z.string(), seq: z.number() }).parse(taken);
    await user("User, last");
    const late = await runBookkeeping(
      {
        ...updatedPlan(
          {
            actor: managed.workspace.actor,
            key: ["id"],
            objectId: managed.objectId,
            organizationId: managed.organizationId,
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
        seq,
      },
      { budgetMs: BOOKKEEPING_BUDGET_MS, label: "test" },
    );
    assert.equal(late.ok, true);
    assert.deepEqual(await noteOf(), ["done", "User, last"]);
    const afterLate = await eventsOf(managed.objectId, recordId);
    const lateEvent = afterLate.find((event) => event.seq === seq.seq);
    assert.deepEqual(lateEvent?.changes, [
      { after: "Renamed", attributeId: managed.nameId, before: "Enriched" },
      { after: "Source, earlier", attributeId: note, superseded: true },
    ]);

    // G8c: a status-only write whose first attempt fails is retried (it keeps its seq) and lands.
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
      assert.equal(outcome.error, null, String(outcome.error));
      assert.equal(await counter.count(), 2, "refused, then booked");
    } finally {
      await counter.drop();
    }
    assert.deepEqual(await noteOf(), ["queued", "User, last"]);
  });

  test("B19 an attribute deleted while a write books: the rest books, no FK error", async () => {
    const extra = await overlayAttribute(managed.workspace, managed.objectId, `Extra ${hex()}`);
    const recordId = await newRecord(managed, "Attributes");
    const deleter = await app().reserve();
    try {
      const [self] = await deleter.unsafe("SELECT pg_backend_pid() AS pid");
      await deleter.unsafe("BEGIN");
      await deleter.unsafe("DELETE FROM attribute WHERE id = $1", [extra]);
      const write = timed(
        updateRecord(managed.workspace, {
          object: "people",
          recordId,
          values: { [extra]: "gone", [managed.nameId]: "Kept", [managed.noteId]: "kept" },
        }),
      );
      await until(async () => {
        const [row] = await app().unsafe(
          `SELECT count(*)::int AS n FROM pg_stat_activity
           WHERE $1::int = ANY (pg_blocking_pids(pid)) AND query ~ 'from "attribute"'`,
          [Number(self?.pid)],
        );
        return Number(row?.n) > 0;
      }, "the write waits on the deleted attribute");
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
      await bootstrapTestWorkspace(tenant.organizationId);
      const { object } = await createObject(tenant.workspace, {
        icon: "box",
        labelPlural: "Leads",
        labelSingular: "Lead",
      });
      const score = await overlayAttribute(tenant.workspace, object.id, "Score");
      const table = `${quoteIdent(managedSchemaName(tenant.organizationId))}.${quoteIdent(object.sourceTable)}`;
      const leads = await app().unsafe(
        `INSERT INTO ${table} (id) SELECT gen_random_uuid() FROM generate_series(1, 60) RETURNING id::text AS id`,
      );
      const people = await getObject(tenant.workspace, "people");
      const persons = await app().unsafe(
        `SELECT id::text AS id FROM ${quoteIdent(managedSchemaName(tenant.organizationId))}.people`,
      );
      const peopleScore = await overlayAttribute(tenant.workspace, people.object.id, "Score");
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
    assert.deepEqual(result.record, { id: result.record.id, readBack: false });
    assert.deepEqual(result.warning, recordedLater(managed, [result.record.id], [managed.noteId]));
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
    const { activity } = await recentActivity(managed.workspace);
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
    assert.deepEqual(created.record, { id: created.record.id, readBack: false });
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
        await until(
          async () => (await nameIn(connected, "209")) === "Doomed",
          "the update committed",
        );
        await connected.source(`DELETE FROM ${connected.table} WHERE id = 209`);
        return await write;
      },
    );
    assert.deepEqual(updated, { record: { id: "209", readBack: false } });
  });

  test("B27 one workspace's 40 bulk updates don't hold up another workspace's writes", async () => {
    const busy = await createTestWorkspace("Busy");
    try {
      await bootstrapTestWorkspace(busy.organizationId);
      const people = await getObject(busy.workspace, "people");
      const name = people.attributes.find((row) => row.slug === "name")?.id ?? "";
      const note = await overlayAttribute(busy.workspace, people.object.id);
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
      await bootstrapTestWorkspace(busy.organizationId);
      const people = await getObject(busy.workspace, "people");
      const name = people.attributes.find((row) => row.slug === "name")?.id ?? "";
      const rows = await app().unsafe(
        `INSERT INTO ${quoteIdent(managedSchemaName(busy.organizationId))}.people (name)
         SELECT 'Bulk ' || i FROM generate_series(1, 200) AS i RETURNING id::text AS id`,
      );
      const ids = rows.map((row) => String(row.id));
      // Columns only: each spends its time in the source (200 UPDATEs on a managed connection),
      // little in bookkeeping, so without a share twice as many as the pool has connections hold
      // every one. With it, they take turns in its share: each waits for the ones before it,
      // within the share's wait (`MANAGED_SHARE_WAIT_MS`).
      const theirs = Promise.all(
        Array.from({ length: 2 * MANAGED_POOL_SIZE }, (_, round) =>
          timed(
            updateRecords(busy.workspace, {
              object: "people",
              updates: ids.map((recordId) => ({ recordId, values: { [name]: `Bulk ${round}` } })),
            }),
          ),
        ),
      );
      // The busy workspace holds its whole share: its transactions on the managed pool.
      const busySchema = managedSchemaName(busy.organizationId);
      await until(async () => {
        const [open] = await app().unsafe(
          `SELECT count(*)::int AS n FROM pg_stat_activity
           WHERE application_name = 'dataembed' AND xact_start IS NOT NULL
             AND position($1 in query) > 0`,
          [busySchema],
        );
        return Number(open?.n ?? 0) >= MANAGED_SHARE_PER_WORKSPACE;
      }, "the busy workspace holds its share of the managed pool");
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

  test("B29 two deletes of one record book one deleted event; a create landing between them keeps its cells, and the delete isn't announced", async () => {
    const id = (await idAttribute()) ?? "";
    await both("210", "old");
    const announced: string[] = [];
    const stop = onWorkspaceEvent((event) => {
      if (
        event.name === "record.deleted" &&
        event.workspace.organizationId === connected.organizationId
      ) {
        announced.push(event.payload.recordId);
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
            const firstHeld = Promise.withResolvers<null>();
            proxy.addRule({
              action: { kind: "delay", ms: 1500 },
              inTransaction: /DELETE FROM/u,
              match: COMMIT,
              onFire: () => firstHeld.resolve(null),
              once: true,
            });
            const first = timed(
              deleteRecords(connected.workspace, { object: "people", recordIds: ["210"] }),
            );
            await firstHeld.promise;
            const second = timed(
              deleteRecords(connected.workspace, { object: "people", recordIds: ["210"] }),
            );
            await until(async () => {
              const [row] = await connected.source(
                `SELECT count(*)::int AS n FROM pg_stat_activity
                 WHERE datname = current_database() AND wait_event_type = 'Lock'
                   AND wait_event IN ('transactionid', 'tuple') AND position($1 in query) > 0`,
                [fixture.schema],
              );
              return Number(row?.n) > 0;
            }, "the second delete waits on the row");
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
    // The first delete booked after the create of its id, so it isn't announced: listeners never
    // hear that a live record was deleted.
    assert.deepEqual(announced, []);
    assert.equal(await nameIn(connected, "210"), "Between");
    assert.deepEqual(await valuesOf(connected.objectId, "210"), ["between"]);
    const kinds = await kindsOf(connected.objectId, "210");
    assert.equal(kinds.filter((kind) => kind === "deleted").length, 1);
  });

  test("B30 an id over 2048 bytes is refused before the source is called; an insert without an id rolls back", async () => {
    // A text key: the id is a valid key value, refused only for its length.
    const keyedObject = await getObject(connected.workspace, "keyed");
    const keyedName = keyedObject.attributes.find((row) => row.columnName === "name")?.id ?? "";
    const keyedNote = await overlayAttribute(connected.workspace, keyedObject.object.id);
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
    const recordId = await newRecord(connected, "Abandoned");
    const cellsBefore = await cellsOf(connected.objectId, recordId);
    const events = await eventsOf(connected.objectId, recordId);
    // Each attempt spends 2.9 s on its cell (under the 3 s statement timeout), then 2.9 s on its
    // enrichment event, its last statement before COMMIT: its 5 s deadline fires during that one.
    // Every attempt does, so the write fails at its budget, and none of them committed.
    const outcome = await withAppTrigger(
      "record_value",
      connected.organizationId,
      `IF NEW.value = '"late"'::jsonb THEN PERFORM pg_sleep(2.9); END IF;`,
      () =>
        withAppTrigger(
          "record_event",
          connected.organizationId,
          `IF NEW.kind = 'enriched' THEN PERFORM pg_sleep(2.9); END IF;`,
          async () => {
            const write = await timed(
              setRecordCells(connected.workspace, {
                cells: [{ attributeId: connected.noteId, recordId, status: "done", value: "late" }],
                object: connected.slug,
              }),
            );
            // Long enough for the last statement to finish, were the attempt still going.
            await sleep(3000);
            return write;
          },
        ),
    );
    assert.ok(outcome.error && hasCode("GATEWAY_TIMEOUT")(outcome.error), String(outcome.error));
    assert.ok(outcome.ms < BOOKKEEPING_BUDGET_MS + 6000, `failed after ${outcome.ms} ms`);
    assert.deepEqual(
      await cellsOf(connected.objectId, recordId),
      cellsBefore,
      "what the caller was told failed didn't land",
    );
    assert.deepEqual(await eventsOf(connected.objectId, recordId), events);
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
      hasCode("BAD_REQUEST", /at most 10,000/u),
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
   * racing a delete of their records: each proves its record and takes its seq, then our database
   * refuses its value until the delete committed in the source, so it books after. The delete
   * books before the writes, or (refused meanwhile) after them.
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
      assert.deepEqual(first.outcomes.fill.value, { written: 0 }, target.kind);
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
      // The delete books after them: both booked their values (they proved their records, and
      // took their seq, before the delete, which waited for them), and the delete then clears
      // them: their events stay where their seq puts them, before "deleted", and nothing
      // follows it.
      const second = await raceOverlayWithDelete(target, false);
      assert.deepEqual(second.outcomes.removed.value, { deleted: 2 }, target.kind);
      assert.equal(
        second.outcomes.fill.error,
        null,
        `${target.kind}: ${second.outcomes.fill.error}`,
      );
      assert.deepEqual(second.outcomes.fill.value, { written: 1 }, target.kind);
      assert.equal(
        second.outcomes.type.error,
        null,
        `${target.kind}: ${second.outcomes.type.error}`,
      );
      for (const [recordId, kind] of [
        [second.filled, "enriched"],
        [second.typed, "updated"],
      ] as const) {
        assert.deepEqual(await cellsOf(target.objectId, recordId), [], target.kind);
        assert.deepEqual(
          await kindsOf(target.objectId, recordId),
          ["created", kind, "deleted"],
          target.kind,
        );
      }
    }
  });

  test("B36 a comment is dated when it takes its seq: times follow seq even when its insert waits", async () => {
    const recordId = await newRecord(managed, "Commented");
    // The workspace's inserts into record_event wait while a session holds an advisory key (a
    // trigger takes it shared; other suites' inserts never wait). The comment proves its record
    // and takes its seq, then its booking waits; a write then takes its seq (in its source
    // transaction) and its booking waits too. The comment, its seq taken before the write's, is
    // dated before it: not when its insert finally ran.
    const key = randomInt(1, 2 ** 31);
    const holder = postgres(process.env.TEST_POSTGRES_URL ?? "", { max: 1, onnotice: () => null });
    /** Sessions waiting for the key: the workspace's inserts into record_event. */
    const waiting = async () => {
      const [row] = await holder.unsafe(
        `SELECT count(*)::int AS n FROM pg_locks
         WHERE locktype = 'advisory' AND NOT granted AND classid = 0 AND objid = ${key}
           AND objsubid = 1`,
      );
      return Number(row?.n ?? 0);
    };
    try {
      await holder.unsafe(`SELECT pg_advisory_lock(${key})`);
      const [commented, written] = await withAppTrigger(
        "record_event",
        managed.organizationId,
        `PERFORM pg_advisory_xact_lock_shared(${key}::bigint);`,
        async () => {
          const commenting = timed(
            commentOnRecord(managed.workspace, { message: "hello", object: "people", recordId }),
          );
          await until(async () => (await waiting()) >= 1, "the comment waits to insert");
          const writing = timed(
            updateRecord(managed.workspace, {
              object: "people",
              recordId,
              values: { [managed.nameId]: "Renamed" },
            }),
          );
          await until(
            async () => (await nameIn(managed, recordId)) === "Renamed",
            "the write took its seq and committed in the source",
          );
          await sleep(300);
          await holder.unsafe(`SELECT pg_advisory_unlock(${key})`);
          return await Promise.all([commenting, writing]);
        },
      );
      assert.equal(commented.error, null, String(commented.error));
      assert.equal(written.value?.warning, undefined);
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

  /** The plan base of a write by the managed workspace's actor. */
  const managedBase = () => ({
    actor: managed.workspace.actor,
    key: ["id"],
    objectId: managed.objectId,
    organizationId: managed.organizationId,
    writeId: randomUUID(),
  });

  /** A cell write of managed `recordId`'s note. */
  const noteWrite = (recordId: string, status: "done" | "queued", value?: string) =>
    value === undefined
      ? { attributeId: managed.noteId, error: null, recordId, status }
      : {
          attributeId: managed.noteId,
          error: null,
          provenance: { actor: managed.workspace.actor },
          recordId,
          status,
          value,
        };

  /** Managed `recordId`'s note as [status, value]. */
  const noteOf = async (recordId: string) => {
    const [cell] = await cellsOf(managed.objectId, recordId);
    return cell ? [cell.status, cell.value] : null;
  };

  const AI_ANSWER = "AI answer";
  const AI_FAILURE = "AI failed";

  /** A cell write the `setCells` of `heldSetCells` holds: an answer, or with no value a failure. */
  const heldWrite = (attributeId: string, recordId: string, value?: string): CellWrite =>
    value === undefined
      ? { attributeId, error: AI_FAILURE, recordId, status: "failed" }
      : { attributeId, recordId, status: "done", value };

  /**
   * A `setCells` of `cells` held between its proof and its booking: it took its `seq`, then our
   * database refuses its rows until `meanwhile` is done, so what that writes is ordered after it
   * and books first.
   */
  const heldSetCells = async (
    target: Target,
    object: string,
    cells: CellWrite[],
    meanwhile: () => Promise<void>,
  ) => {
    const holding = await createSwitch(true);
    const refused = await createCounter();
    try {
      return await withAppTrigger(
        "record_value",
        target.organizationId,
        `IF (NEW.value = '"${AI_ANSWER}"'::jsonb OR NEW.error = '${AI_FAILURE}') AND ${holding.on}
         THEN ${refused.tick} ${REFUSE} END IF;`,
        async () => {
          const writing = setRecordCells(target.workspace, { cells, object });
          await until(
            async () => (await refused.count()) > 0,
            "the write proved its records and is booking",
          );
          await meanwhile();
          await holding.set(false);
          return await writing;
        },
      );
    } finally {
      await Promise.all([holding.drop(), refused.drop()]);
    }
  };

  /** Target `recordId`'s note as [status, value]. */
  const noteIn = async (target: Target, recordId: string) => {
    const cells = await cellsOf(target.objectId, recordId);
    const note = cells.find((cell) => cell.attributeId === target.noteId);
    return note ? [note.status, note.value] : null;
  };

  test("B39 setCells counts a cell a write ordered after it replaced as not stored, the rest as stored", async () => {
    for (const target of targets) {
      const replaced = await newRecord(target, "Replaced", "start");
      const kept = await newRecord(target, "Kept", "start");

      const answers = await heldSetCells(
        target,
        target.slug,
        [heldWrite(target.noteId, replaced, AI_ANSWER), heldWrite(target.noteId, kept, AI_ANSWER)],
        async () => {
          await setNote(target, replaced, "typed");
        },
      );

      assert.deepEqual(answers, { written: 1 }, target.kind);
      assert.deepEqual(await noteIn(target, replaced), ["done", "typed"], target.kind);
      assert.deepEqual(await noteIn(target, kept), ["done", AI_ANSWER], target.kind);
    }
  });

  test("B39 setCells counts a status a later status replaced as not stored, a value under that status as stored", async () => {
    for (const target of targets) {
      const mark = (recordId: string) => async () => {
        await setRecordCells(target.workspace, {
          cells: [{ attributeId: target.noteId, recordId, status: "running" }],
          object: target.slug,
        });
      };
      const failed = await newRecord(target, "Failed", "start");
      const answered = await newRecord(target, "Answered", "start");

      const failure = await heldSetCells(
        target,
        target.slug,
        [heldWrite(target.noteId, failed)],
        mark(failed),
      );
      const answer = await heldSetCells(
        target,
        target.slug,
        [heldWrite(target.noteId, answered, AI_ANSWER)],
        mark(answered),
      );

      assert.deepEqual(failure, { written: 0 }, target.kind);
      assert.deepEqual(await noteIn(target, failed), ["running", "start"], target.kind);
      assert.deepEqual(answer, { written: 1 }, target.kind);
      assert.deepEqual(await noteIn(target, answered), ["running", AI_ANSWER], target.kind);
    }
  });

  test("B39 setCells doesn't count a cell whose field was deleted after its proof", async () => {
    for (const target of targets) {
      const recordId = await newRecord(target, "Kept", "start");
      const doomed = await overlayAttribute(target.workspace, target.objectId, "Doomed");

      const answers = await heldSetCells(
        target,
        target.slug,
        [heldWrite(target.noteId, recordId, AI_ANSWER), heldWrite(doomed, recordId, AI_ANSWER)],
        async () => {
          await deleteAttribute(target.workspace, { attribute: doomed, object: target.objectId });
        },
      );

      assert.deepEqual(answers, { written: 1 }, target.kind);
      assert.deepEqual(await noteIn(target, recordId), ["done", AI_ANSWER], target.kind);
    }
  });

  test("B39 setCells doesn't count a cell whose object was deleted after its proof", async () => {
    const { object } = await createObject(managed.workspace, {
      icon: "box",
      labelPlural: "Leads",
      labelSingular: "Lead",
    });
    const score = await overlayAttribute(managed.workspace, object.id, "Score");
    const { record } = await createRecord(managed.workspace, { object: object.id, values: {} });

    const answers = await heldSetCells(
      managed,
      object.id,
      [heldWrite(score, record.id, AI_ANSWER)],
      async () => {
        await deleteObject(managed.workspace, object.id);
      },
    );

    assert.deepEqual(answers, { written: 0 });
  });

  test("B40 a booking that finds its own attempt landed answers what that stored, not what it planned", async () => {
    const options = { budgetMs: BOOKKEEPING_BUDGET_MS, label: "test" };
    const kept = await newRecord(managed, "Kept", "start");
    const replaced = await newRecord(managed, "Replaced", "start");
    const marked = await newRecord(managed, "Marked", "start");
    const answered = await seqNow();
    const queued = await seqNow();
    await setNote(managed, replaced, "typed");
    // Its event is what a retry finds of an answer; a mark has none and is resolved as new.
    const answers = {
      ...enrichedPlan(managedBase(), [
        noteWrite(kept, "done", AI_ANSWER),
        noteWrite(replaced, "done", AI_ANSWER),
      ]),
      seq: answered,
    };
    const mark = { ...enrichedPlan(managedBase(), [noteWrite(marked, "queued")]), seq: queued };

    for (const plan of [answers, mark]) {
      const first = await runBookkeeping(plan, options);
      const again = await runBookkeeping(plan, options);
      assert.ok(first.ok && again.ok);
      assert.equal(first.written, 1);
      assert.equal(again.written, 1);
    }
    assert.deepEqual(await noteOf(kept), ["done", AI_ANSWER]);
    assert.deepEqual(await noteOf(replaced), ["done", "typed"]);
  });

  /** What booking an answer to managed `recordId`'s note again says, after `meanwhile`. */
  const retriedAnswer = async (recordId: string, meanwhile: () => Promise<void>) => {
    const options = { budgetMs: BOOKKEEPING_BUDGET_MS, label: "test" };
    const plan = {
      ...enrichedPlan(managedBase(), [noteWrite(recordId, "done", AI_ANSWER)]),
      seq: await seqNow(),
    };
    const first = await runBookkeeping(plan, options);
    assert.ok(first.ok);
    assert.equal(first.written, 1);
    await meanwhile();
    const again = await runBookkeeping(plan, options);
    assert.ok(again.ok);
    return again;
  };

  test("B40 a retry counts an answer whose value stands under a later status mark", async () => {
    const recordId = await newRecord(managed, "Marked", "start");

    const { written } = await retriedAnswer(recordId, async () => {
      await setRecordCells(managed.workspace, {
        cells: [{ attributeId: managed.noteId, recordId, status: "running" }],
        object: managed.slug,
      });
    });

    assert.equal(written, 1);
    assert.deepEqual(await noteOf(recordId), ["running", AI_ANSWER]);
  });

  test("B40 a retry doesn't count an answer a later delete cleared, and reports it dropped", async () => {
    const recordId = await newRecord(managed, "Deleted", "start");

    const { dropped, written } = await retriedAnswer(recordId, async () => {
      await deleteRecords(managed.workspace, { object: managed.slug, recordIds: [recordId] });
    });

    assert.equal(written, 0);
    assert.deepEqual(dropped, [{ attributeId: managed.noteId, recordId }]);
    assert.equal(await noteOf(recordId), null);
  });

  test("G8a/G8d a value booked at a lower seq after a status mark sets the value, not the status; a release keeps the mark's seq", async () => {
    const recordId = await newRecord(managed, "Marked", "start");
    const earlier = await seqNow();
    await setRecordCells(managed.workspace, {
      cells: [{ attributeId: managed.noteId, recordId, status: "running" }],
      object: managed.slug,
    });
    // G8a: the value write, ordered before the mark, books after it.
    await bookAt(earlier, enrichedPlan(managedBase(), [noteWrite(recordId, "done", "late value")]));
    assert.deepEqual(await noteOf(recordId), ["running", "late value"]);
    // G8d: a release changes the status but keeps the mark's seq: a write ordered before the
    // mark still doesn't change it, one ordered after does.
    const beforeMark = await seqNow();
    await setRecordCells(managed.workspace, {
      cells: [{ attributeId: managed.noteId, recordId, status: "running" }],
      object: managed.slug,
    });
    await setRecordCells(managed.workspace, {
      cells: [{ attributeId: managed.noteId, error: "Cancelled.", recordId, status: "failed" }],
      object: managed.slug,
      onlyIfStatus: ["running"],
    });
    await bookAt(beforeMark, enrichedPlan(managedBase(), [noteWrite(recordId, "queued")]));
    assert.deepEqual(await noteOf(recordId), ["failed", "late value"]);
    await setRecordCells(managed.workspace, {
      cells: [{ attributeId: managed.noteId, recordId, status: "queued" }],
      object: managed.slug,
    });
    assert.deepEqual(await noteOf(recordId), ["queued", "late value"]);
  });

  test("G8b a delete or a fresh create booked at a lower seq keeps a later status mark", async () => {
    for (const kind of ["deleted", "created"] as const) {
      const recordId = await newRecord(managed, `Cleared ${kind}`, "old value");
      const earlier = await seqNow();
      await setRecordCells(managed.workspace, {
        cells: [{ attributeId: managed.noteId, recordId, status: "queued" }],
        object: managed.slug,
      });
      await bookAt(
        earlier,
        kind === "deleted"
          ? deletedPlan(managedBase(), [recordId])
          : createdPlan(managedBase(), [{ cells: [], columns: [], recordId }], true),
      );
      // The value is cleared (set before the clearing write); the later mark stands.
      assert.deepEqual(await noteOf(recordId), ["queued", null], kind);
    }
  });

  test("G8e a release meeting a booking that holds its keys past the lock timeout is retried and lands", async () => {
    const recordId = await newRecord(managed, "Released");
    await setRecordCells(managed.workspace, {
      cells: [{ attributeId: managed.noteId, recordId, status: "running" }],
      object: managed.slug,
    });
    const outcome = await withAppTrigger(
      "record_value",
      managed.organizationId,
      `IF NEW.value = '"slow"'::jsonb THEN PERFORM pg_sleep(0.8); END IF;`,
      async () => {
        const slow = timed(
          setRecordCells(managed.workspace, {
            cells: [{ attributeId: managed.noteId, recordId, status: "running", value: "slow" }],
            object: managed.slug,
          }),
        );
        await sleep(200);
        const release = await timed(
          setRecordCells(managed.workspace, {
            cells: [
              { attributeId: managed.noteId, error: "Timed out.", recordId, status: "failed" },
            ],
            object: managed.slug,
            onlyIfStatus: ["running"],
          }),
        );
        return { release, slow: await slow };
      },
    );
    assert.equal(outcome.slow.error, null, String(outcome.slow.error));
    assert.equal(outcome.release.error, null, String(outcome.release.error));
    assert.ok(outcome.release.ms >= 400, `the release waited (${outcome.release.ms} ms)`);
    assert.deepEqual(await noteOf(recordId), ["failed", "slow"]);
  });

  test("I1 the object's row locked in our database: creates fail fast with nothing written; another workspace books", async () => {
    const holder = postgres(process.env.TEST_POSTGRES_URL ?? "", { max: 1, onnotice: () => null });
    try {
      const outcomes = await holder.begin(async (tx) => {
        await tx.unsafe("SELECT 1 FROM public.object WHERE id = $1 FOR UPDATE", [
          connected.objectId,
        ]);
        const creates = Array.from({ length: 12 }, (_, index) =>
          timed(
            createRecord(connected.workspace, {
              object: connected.slug,
              values: { [connected.nameId]: `Blocked ${index}` },
            }),
          ),
        );
        const other = await timed(newRecord(managed, "Elsewhere", "booked"));
        const settled = await Promise.all(creates);
        // While the lock is still held: no statement still waits on it. Scoped to what this
        // lock blocks, so other suites' deliberate lock waits in the same database don't count.
        const [waiting] = await tx.unsafe(
          `SELECT count(*)::int AS n FROM pg_stat_activity
           WHERE pg_backend_pid() = ANY (pg_blocking_pids(pid))`,
        );
        return { creates: settled, other, waiting: Number(waiting?.n) };
      });
      for (const outcome of outcomes.creates) {
        assert.ok(
          outcome.error && hasCode("GATEWAY_TIMEOUT")(outcome.error),
          `${String(outcome.error)} (${String(outcome.error?.cause)})`,
        );
        assert.ok(outcome.ms < 2500, `failed after ${outcome.ms} ms`);
      }
      assert.equal(outcomes.other.error, null, String(outcomes.other.error));
      assert.ok(outcomes.other.ms < 1500, `the other workspace booked in ${outcomes.other.ms} ms`);
      const [blocked] = await connected.source(
        `SELECT count(*)::int AS n FROM ${connected.table} WHERE name LIKE 'Blocked %'`,
      );
      assert.equal(blocked?.n, 0, "nothing reached the source");
      assert.equal(outcomes.waiting, 0, "no connection of ours waits");
    } finally {
      await holder.end();
    }
  });

  test("G7 three workspaces' contention: a fourth books at once; no booking waits on a lock past its timeout", async () => {
    const busy = await Promise.all(
      [1, 2, 3].map(async (index) => {
        const busyOwner = await createTestWorkspace(`Busy ${index}`);
        await bootstrapTestWorkspace(busyOwner.organizationId);
        const people = await getObject(busyOwner.workspace, "people");
        const target: Target = {
          ...managed,
          nameId: people.attributes.find((row) => row.slug === "name")?.id ?? "",
          noteId: await overlayAttribute(busyOwner.workspace, people.object.id),
          objectId: people.object.id,
          organizationId: busyOwner.organizationId,
          table: `${quoteIdent(managedSchemaName(busyOwner.organizationId))}.people`,
          workspace: busyOwner.workspace,
        };
        const hot = await newRecord(target, "Hot");
        const bulk = await Promise.all(
          Array.from({ length: 40 }, (_, row) => newRecord(target, `Bulk ${row}`)),
        );
        return { bulk, busyOwner, hot, target };
      }),
    );
    const quiet = await newRecord(managed, "Quiet", "before");
    const sampler = postgres(process.env.TEST_POSTGRES_URL ?? "", { max: 1, onnotice: () => null });
    const longest = { ms: 0 };
    const sampling = { on: true };
    const sample = async () => {
      while (sampling.on) {
        const [row] = await sampler.unsafe(
          `SELECT coalesce(max(extract(epoch FROM now() - state_change) * 1000), 0)::int AS ms
           FROM pg_stat_activity
           WHERE datname = current_database() AND wait_event_type = 'Lock'
             AND query ~* '(record_value|record_event|FOR KEY SHARE|pg_advisory_xact_lock)'`,
        );
        longest.ms = Math.max(longest.ms, Number(row?.ms ?? 0));
        await sleep(25);
      }
    };
    try {
      const sampled = sample();
      const load = busy.flatMap(({ bulk, hot, target }) => [
        ...Array.from({ length: 8 }, (_, index) =>
          timed(
            updateRecord(target.workspace, {
              object: target.slug,
              recordId: hot,
              values: { [target.noteId]: `hot ${index}` },
            }),
          ),
        ),
        timed(
          updateRecords(target.workspace, {
            object: target.slug,
            updates: bulk.map((recordId, index) => ({
              recordId,
              values: { [target.nameId]: `Bulk ${index}!`, [target.noteId]: `bulk ${index}` },
            })),
          }),
        ),
      ]);
      await sleep(200);
      const overlay = await timed(
        updateRecord(managed.workspace, {
          object: managed.slug,
          recordId: quiet,
          values: { [managed.noteId]: "after" },
        }),
      );
      const update = await timed(
        updateRecord(managed.workspace, {
          object: managed.slug,
          recordId: quiet,
          values: { [managed.nameId]: "Quiet!" },
        }),
      );
      for (const outcome of [overlay, update]) {
        assert.equal(outcome.error, null, String(outcome.error));
        assert.equal(outcome.value?.warning, undefined);
        assert.ok(outcome.ms < 1500, `booked in ${outcome.ms} ms`);
      }
      const settled = await Promise.all(load);
      sampling.on = false;
      await sampled;
      // A bookkeeping wait is bounded by the lock timeout (250 ms), give or take a sample.
      assert.ok(longest.ms < 400, `a booking waited ${longest.ms} ms for a lock`);
      // Overlay-only writes fail only with nothing saved; committed writes past the budget are
      // recorded later: the next sweep books them.
      for (const outcome of settled) {
        const warning =
          outcome.value && "warning" in outcome.value ? outcome.value.warning : undefined;
        assert.ok(
          outcome.error === null
            ? warning === undefined || warning.code === "RECORDING_DELAYED"
            : hasCode("GATEWAY_TIMEOUT")(outcome.error) ||
                hasCode("SERVICE_UNAVAILABLE")(outcome.error),
          String(outcome.error ?? warning?.code),
        );
      }
      for (const { target } of busy) {
        await db
          .update(recordWriteIntent)
          .set({ nextAttemptAt: new Date() })
          .where(eq(recordWriteIntent.objectId, target.objectId));
        await sweepIntents(target.organizationId);
        assert.deepEqual(
          await db
            .select()
            .from(recordWriteIntent)
            .where(eq(recordWriteIntent.objectId, target.objectId)),
          [],
        );
      }
    } finally {
      sampling.on = false;
      await sampler.end();
      for (const { busyOwner } of busy) {
        await busyOwner.remove();
      }
    }
  });
});
