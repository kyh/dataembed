/**
 * What our database holds for records, for tests to compare against: a record's events and
 * overlay cells, an object's pending write intents, and switches and counters a trigger reads. Import
 * `./test-env` first.
 */
import { randomBytes } from "node:crypto";

import { and, asc, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { recordEvent, recordValue, recordWriteIntent } from "@repo/db/drizzle-schema";

import { getManagedPool } from "../datasource/postgres/pool-cache";
import { quoteIdent } from "../datasource/postgres/sql";

/** A record's events, in timeline order. */
export const eventsOf = (objectId: string, recordId: string) =>
  db
    .select({
      actor: recordEvent.actor,
      changes: recordEvent.changes,
      clears: recordEvent.clears,
      createdAt: recordEvent.createdAt,
      kind: recordEvent.kind,
      seq: recordEvent.seq,
      writeId: recordEvent.writeId,
    })
    .from(recordEvent)
    .where(and(eq(recordEvent.objectId, objectId), eq(recordEvent.recordId, recordId)))
    .orderBy(asc(recordEvent.seq));

/** A record's event kinds, in timeline order. */
export const kindsOf = async (objectId: string, recordId: string) => {
  const events = await eventsOf(objectId, recordId);
  return events.map((event) => event.kind);
};

/** A record's overlay cells, by attribute. */
export const cellsOf = (objectId: string, recordId: string) =>
  db
    .select({
      attributeId: recordValue.attributeId,
      status: recordValue.status,
      statusSeq: recordValue.statusSeq,
      value: recordValue.value,
      valueSeq: recordValue.valueSeq,
    })
    .from(recordValue)
    .where(and(eq(recordValue.objectId, objectId), eq(recordValue.recordId, recordId)))
    .orderBy(asc(recordValue.attributeId));

/** An object's pending write intents. */
export const intentsOf = (objectId: string) =>
  db.select().from(recordWriteIntent).where(eq(recordWriteIntent.objectId, objectId));

/** Drops the intents a test left behind on purpose, so no later sweep books them. */
export const dropIntents = (objectId: string) =>
  db.delete(recordWriteIntent).where(eq(recordWriteIntent.objectId, objectId));

/** Makes an object's pending intents due now, as if their lease had ended. */
export const intentsDueNow = (objectId: string) =>
  getManagedPool().unsafe(
    "UPDATE record_write_intent SET next_attempt_at = now() WHERE object_id = $1",
    [objectId],
  );

/** A switch a trigger on our database reads (`switch.on`, in SQL), flipped from the test. */
export const createSwitch = async (on: boolean) => {
  const app = getManagedPool();
  const name = `public.${quoteIdent(`test_switch_${randomBytes(4).toString("hex")}`)}`;
  await app.unsafe(
    `CREATE TABLE ${name} (on_ boolean NOT NULL); INSERT INTO ${name} VALUES (${on})`,
  );
  return {
    drop: () => app.unsafe(`DROP TABLE IF EXISTS ${name}`),
    on: `(SELECT on_ FROM ${name})`,
    set: (value: boolean) => app.unsafe(`UPDATE ${name} SET on_ = ${value}`),
  };
};

/** A sequence for a trigger to count with (`nextval` isn't rolled back). */
export const createCounter = async () => {
  const app = getManagedPool();
  const name = `public.${quoteIdent(`test_count_${randomBytes(4).toString("hex")}`)}`;
  await app.unsafe(`CREATE SEQUENCE ${name}`);
  return {
    /** How many times `nextval` ran. */
    count: async () => {
      const [row] = await app.unsafe(
        `SELECT CASE WHEN is_called THEN last_value ELSE 0 END AS n FROM ${name}`,
      );
      return Number(row?.n);
    },
    drop: () => app.unsafe(`DROP SEQUENCE IF EXISTS ${name}`),
    /** True the first time it is evaluated, in SQL. */
    first: `nextval('${name}') = 1`,
    /** Counts one, in plpgsql. */
    tick: `PERFORM nextval('${name}');`,
  };
};
