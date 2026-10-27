import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import postgres from "postgres";
import { z } from "zod";

import { until } from "../../testing/timing";
import { withSideConnection } from "../pool-cache";
import { commitStatus, identityOf, resolveCommit, SYSTEM_IDENTIFIER_SQL } from "./outcome";

/**
 * Reading a transaction's outcome (`outcome.ts`) while it hasn't ended: an open transaction
 * reads `in progress` whether or not it holds the server's newest xid (one at or above the
 * snapshot's xmax, which `txid_status` alone would refuse), and a resolution keeps polling until
 * it ends. Runs against our database (`POSTGRES_URL`), the server `resolveCommit` reaches.
 */
const url = process.env.TEST_POSTGRES_URL ?? "";
const skip = url ? false : "TEST_POSTGRES_URL is unset";
const ENDPOINT = "target:managed";

/** One status read, on a dedicated connection as `resolveCommit` reads it. */
const statusOf = (xid: string) =>
  withSideConnection({ kind: "app" }, (side) => commitStatus(side, xid, ENDPOINT));

describe("reading a transaction that hasn't ended", { skip }, () => {
  let sql: postgres.Sql;
  let identity = "";

  before(async () => {
    sql = postgres(url, { max: 2, onnotice: () => null });
    const [row] = await sql.unsafe(`SELECT ${SYSTEM_IDENTIFIER_SQL} AS "system"`);
    identity = identityOf(z.object({ system: z.string().nullable() }).parse(row).system, ENDPOINT);
  });

  after(async () => {
    await sql.end({ timeout: 2 });
  });

  /** Opens a transaction that commits after `ms`; returns once it has its xid. */
  const openFor = async (ms: number) => {
    const opened = { xid: "" };
    const committing = sql.begin(async (tx) => {
      const [row] = await tx.unsafe(`SELECT txid_current()::text AS "xid"`);
      opened.xid = z.object({ xid: z.string() }).parse(row).xid;
      await sleep(ms);
    });
    await until(() => Promise.resolve(opened.xid !== ""), "the transaction has its xid");
    return { committing, xid: opened.xid };
  };

  test("an open transaction, and an xid at or above the snapshot's xmax, read in progress", async () => {
    const open = await openFor(300);
    // Nothing that ended can be newer than an xid this far ahead: it is at or above xmax.
    const ahead = String(BigInt(open.xid) + 1_000_000n);
    assert.deepEqual(await statusOf(open.xid), { identity, status: "in progress" });
    assert.deepEqual(await statusOf(ahead), { identity, status: "in progress" });
    await open.committing;
    const ended = await statusOf(open.xid);
    assert.equal(ended.status, "committed");
  });

  test("a resolution keeps polling an open transaction until its COMMIT lands", async () => {
    const open = await openFor(1000);
    const outcome = await resolveCommit({ kind: "app" }, null, { identity, xid: open.xid });
    await open.committing;
    assert.equal(outcome, "committed");
  });
});
