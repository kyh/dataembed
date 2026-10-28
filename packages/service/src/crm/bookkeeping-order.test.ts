// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { after, afterEach, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import type { JsonValue } from "@repo/contract/crm/value-schema";
import { and, asc, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { recordEvent, recordValue } from "@repo/db/drizzle-schema";
import type postgres from "postgres";

import { managedSchemaName } from "../datasource/managed/schema-manager";
import { getManagedPool } from "../datasource/pool-cache";
import { quoteIdent } from "../datasource/postgres/sql";
import type { ConnectedFixture } from "../testing/connected-source";
import {
  connectedSuiteSkip,
  createConnectedFixture,
  customerDatabaseUrl,
} from "../testing/connected-source";
import type { PgProxy } from "../testing/pg-proxy";
import { startPgProxy, targetOf } from "../testing/pg-proxy";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { createAttribute } from "./attributes";
import { ensureWorkspace } from "./bootstrap";
import { getObject } from "./objects";
import { updateRecord } from "./records";
import { createRecord } from "../testing/records";

/**
 * The order writes of one record are booked in (`bookkeeping.ts`), against real Postgres: our
 * database, and a customer's (TEST_DATASOURCE_URL, behind a proxy that can delay a statement).
 *
 * Bursts: 24 updates sent at once, of a column only, of a column and a field we store (overlay),
 * or of the overlay field only, on a managed and on a connected source. Every write gets exactly
 * one event, an overlay value a write with a higher `seq` (taken when each proved the record) set
 * first listed as superseded. In `seq` order each field's before → after chain over the changes
 * that weren't superseded must be unbroken from the value before the burst; the last change of
 * each field (the highest `seq`'s) is never superseded, and the record must end with its value;
 * and column changes must be listed in the order the source applied them, which a trigger on the
 * source table logs as each UPDATE runs (under the row lock). And one race made on purpose: a
 * write sent first whose row lock is taken second.
 */
const BURST = 24;

type Mode = "column" | "mixed" | "overlay";

/** One object a burst writes to: its workspace, attributes and source table. */
interface Target {
  kind: "managed" | "connected";
  nameId: string;
  noteId: string;
  objectId: string;
  /** Runs SQL on the source. */
  source: (text: string, params?: string[]) => Promise<postgres.Row[]>;
  /** The source's schema, quoted. */
  schema: string;
  workspace: WorkspaceContext;
}

/** An overlay attribute (an AI one: overlay on managed objects too). */
const noteAttribute = async (workspace: WorkspaceContext, objectId: string) => {
  const { attribute } = await createAttribute(workspace, {
    config: { plugin: { prompt: "Note?" } },
    label: "Note",
    object: objectId,
    type: "ai-enrich/ai",
  });
  assert.equal(attribute.storage, "overlay");
  return attribute.id;
};

/** Logs every change of a person's name to `<schema>.applied`, in the order the UPDATEs ran. */
const APPLY_LOG = (schema: string) => `
CREATE TABLE ${schema}.applied (n bigserial PRIMARY KEY, id text NOT NULL, name text);
CREATE FUNCTION ${schema}.log_applied() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO ${schema}.applied (id, name) VALUES (NEW.id::text, NEW.name);
  RETURN NEW;
END $$;
CREATE TRIGGER log_applied AFTER UPDATE OF name ON ${schema}.people
  FOR EACH ROW WHEN (OLD.name IS DISTINCT FROM NEW.name) EXECUTE FUNCTION ${schema}.log_applied();
`;

/** The names the source gave a record, in the order it applied them. */
const appliedNames = async (target: Target, recordId: string) => {
  const rows = await target.source(
    `SELECT name FROM ${target.schema}.applied WHERE id = $1 ORDER BY n`,
    [recordId],
  );
  return rows.map((row) => String(row.name));
};

/** What write `index` of a burst sets. */
const valuesOf = (target: Target, mode: Mode, index: number) => {
  const values: Record<string, JsonValue> = {};
  if (mode !== "overlay") {
    values[target.nameId] = `name ${index}`;
  }
  if (mode !== "column") {
    values[target.noteId] = `note ${index}`;
  }
  return values;
};

/** The attributes a burst of `mode` writes. */
const attributesOf = (target: Target, mode: Mode) =>
  [mode === "overlay" ? null : target.nameId, mode === "column" ? null : target.noteId].filter(
    (id): id is string => id !== null,
  );

/** A record's `updated` events, in timeline (`seq`) order. */
const updatesOf = async (target: Target, recordId: string) => {
  const events = await db
    .select({ changes: recordEvent.changes, kind: recordEvent.kind, seq: recordEvent.seq })
    .from(recordEvent)
    .where(and(eq(recordEvent.objectId, target.objectId), eq(recordEvent.recordId, recordId)))
    .orderBy(asc(recordEvent.seq));
  return events.filter((event) => event.kind === "updated");
};

/** The values a record ends with: its name in the source and its stored note. */
const storedValues = async (target: Target, recordId: string) => {
  const [row] = await target.source(
    `SELECT name FROM ${target.schema}.people WHERE id::text = $1`,
    [recordId],
  );
  const [cell] = await db
    .select({ value: recordValue.value })
    .from(recordValue)
    .where(
      and(
        eq(recordValue.objectId, target.objectId),
        eq(recordValue.attributeId, target.noteId),
        eq(recordValue.recordId, recordId),
      ),
    );
  return { [target.nameId]: row?.name ?? null, [target.noteId]: cell?.value ?? null };
};

/** A new record whose name and note are "start". */
const newRecord = async (target: Target) => {
  const { record } = await createRecord(target.workspace, {
    object: "people",
    values: { [target.nameId]: "start", [target.noteId]: "start" },
  });
  return record.id;
};

/**
 * A record's updates as `name: before -> after, note: …`, in timeline order (a superseded value
 * as `note: superseded -> after`).
 */
const timelineOf = async (target: Target, recordId: string) => {
  const events = await updatesOf(target, recordId);
  return events.map((event) =>
    event.changes
      .map(
        (change) =>
          `${change.attributeId === target.nameId ? "name" : "note"}: ${change.superseded === true ? "superseded" : String(change.before)} -> ${String(change.after)}`,
      )
      .join(", "),
  );
};

/** Sends a burst of `mode` writes to a new record and checks what was booked. */
const burst = async (target: Target, mode: Mode) => {
  const recordId = await newRecord(target);
  const outcomes = await Promise.all(
    Array.from({ length: BURST }, (_, index) =>
      updateRecord(target.workspace, {
        object: "people",
        recordId,
        values: valuesOf(target, mode, index),
      }),
    ),
  );
  for (const outcome of outcomes) {
    assert.equal(outcome.warning, undefined, JSON.stringify(outcome.warning));
  }
  const events = await updatesOf(target, recordId);
  const timeline = await timelineOf(target, recordId);
  assert.equal(events.length, BURST, `one event per write:\n${timeline.join("\n")}`);
  for (const attributeId of attributesOf(target, mode)) {
    const written = events.flatMap((event) =>
      event.changes.flatMap((change) => (change.attributeId === attributeId ? [change.after] : [])),
    );
    assert.equal(written.length, BURST, `a write's value missing:\n${timeline.join("\n")}`);
    assert.equal(new Set(written).size, BURST, `a write listed twice:\n${timeline.join("\n")}`);
  }
  const stored = await storedValues(target, recordId);
  for (const attributeId of attributesOf(target, mode)) {
    const changes = events.flatMap((event) =>
      event.changes.filter((change) => change.attributeId === attributeId),
    );
    // In seq order, each change that wasn't superseded starts from the value the one before it
    // left.
    let current: JsonValue = "start";
    for (const change of changes) {
      if (change.superseded !== true) {
        assert.deepEqual(change.before, current, `a broken chain:\n${timeline.join("\n")}`);
        current = change.after;
      }
    }
    const last = changes.at(-1);
    assert.ok(last && last.superseded !== true, "the highest seq's change is never superseded");
    assert.deepEqual(stored[attributeId], current, "the record ends with the last change");
    assert.deepEqual(last.after, stored[attributeId], "the last event has the record's value");
  }
  if (mode !== "overlay") {
    const names = events.map(
      (event) => event.changes.find((change) => change.attributeId === target.nameId)?.after,
    );
    assert.deepEqual(names, await appliedNames(target, recordId), "listed in the source's order");
  }
};

describe("the order of concurrent writes to one record", { skip: connectedSuiteSkip }, () => {
  let proxy: PgProxy;
  let fixture: ConnectedFixture;
  let owner: TestWorkspace;
  const targets: Target[] = [];

  before(async () => {
    proxy = await startPgProxy(targetOf(customerDatabaseUrl()));
    fixture = await createConnectedFixture(
      (S) => `CREATE TABLE ${S}.people (
                id int GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                name text NOT NULL
              );
              ${APPLY_LOG(S)}`,
      ["people"],
      { via: { host: "127.0.0.1", port: proxy.port } },
    );
    const connected = await getObject(fixture.owner.workspace, "people");
    owner = await createTestWorkspace("Bursts");
    await ensureWorkspace(owner.organizationId);
    const managed = await getObject(owner.workspace, "people");
    const managedSchema = quoteIdent(managedSchemaName(owner.organizationId));
    await getManagedPool().unsafe(APPLY_LOG(managedSchema));
    targets.push(
      {
        kind: "managed",
        nameId: managed.attributes.find((row) => row.slug === "name")?.id ?? "",
        noteId: await noteAttribute(owner.workspace, managed.object.id),
        objectId: managed.object.id,
        schema: managedSchema,
        source: (text, params = []) => getManagedPool().unsafe(text, params),
        workspace: owner.workspace,
      },
      {
        kind: "connected",
        nameId: connected.attributes.find((row) => row.columnName === "name")?.id ?? "",
        noteId: await noteAttribute(fixture.owner.workspace, connected.object.id),
        objectId: connected.object.id,
        schema: fixture.S,
        source: (text, params = []) => fixture.customer.unsafe(text, params),
        workspace: fixture.owner.workspace,
      },
    );
  });

  afterEach(() => {
    proxy.clearRules();
  });

  after(async () => {
    try {
      await owner.remove();
      await fixture.remove();
    } finally {
      await closeTestPools();
      await proxy.close();
    }
  });

  test("connected: a write sent first whose row lock is taken second is listed second, and its values stand", async () => {
    const target = targets.find((candidate) => candidate.kind === "connected");
    assert.ok(target);
    const recordId = await newRecord(target);
    const both = (value: string) =>
      updateRecord(target.workspace, {
        object: "people",
        recordId,
        values: { [target.nameId]: value, [target.noteId]: value },
      });
    // The first write's row-locking read reaches the source late: the second write, sent after
    // it, takes the row lock first, and the source applies it first.
    proxy.addRule({ action: { kind: "delay", ms: 800 }, match: /FOR NO KEY UPDATE/u, once: true });
    const first = both("first");
    await sleep(200);
    const second = both("second");
    for (const outcome of await Promise.all([first, second])) {
      assert.equal(outcome.warning, undefined);
    }
    assert.deepEqual(await appliedNames(target, recordId), ["second", "first"]);
    assert.deepEqual(await timelineOf(target, recordId), [
      "name: start -> second, note: start -> second",
      "name: second -> first, note: second -> first",
    ]);
    assert.deepEqual(await storedValues(target, recordId), {
      [target.nameId]: "first",
      [target.noteId]: "first",
    });
  });

  for (const kind of ["managed", "connected"] as const) {
    for (const mode of ["column", "mixed", "overlay"] as const) {
      test(`${kind}: ${BURST} concurrent ${mode} writes get ${BURST} events, chained in seq order`, async () => {
        const target = targets.find((candidate) => candidate.kind === kind);
        assert.ok(target);
        await burst(target, mode);
      });
    }
  }
});
