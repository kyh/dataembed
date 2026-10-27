import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import postgres from "postgres";
import { z } from "zod";

import { until } from "../../testing/timing";
import { withSideConnection } from "../pool-cache";
import { commitStatus, identityOf, identitySql, resolveCommit, trustedStatus } from "./outcome";

/**
 * Reading a transaction's outcome (`outcome.ts`): an open transaction reads `in progress`,
 * whether or not it holds the server's newest xid (one at or above the snapshot's xmax), and a
 * resolution keeps polling until it ends; an xid the server never assigned (its history doesn't
 * hold it: a restore, a failover) reads `unassigned` and can't be known, nor can an answer from
 * another timeline of the same server. The identity names the server and its timeline. Runs
 * against our database (`POSTGRES_URL`), the server `resolveCommit` reaches.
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
    const [row] = await sql.unsafe(`SELECT ${identitySql({ system: true, timeline: true })}`);
    identity = identityOf(
      z.object({ system: z.string().nullable(), timeline: z.string().nullable() }).parse(row),
      ENDPOINT,
    );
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

  test("the identity names the server's system identifier and the timeline it writes WAL on", async () => {
    const [server] = await sql.unsafe(
      `SELECT system_identifier::text AS "system", substr(pg_walfile_name(pg_current_wal_insert_lsn()), 1, 8) AS "wal" FROM pg_control_system()`,
    );
    const read = z.object({ system: z.string(), wal: z.string() }).parse(server);
    assert.equal(identity, `sys:${read.system}/tl:${Number.parseInt(read.wal, 16)}`);
    // What a role that can't read them falls back to: the endpoint, then nothing.
    assert.equal(identityOf({ system: null, timeline: "0000000A" }, ENDPOINT), `${ENDPOINT}/tl:10`);
    assert.equal(identityOf({ system: "7", timeline: null }, ENDPOINT), "sys:7");
    assert.equal(identityOf(undefined, ENDPOINT), ENDPOINT);
  });

  test("an open transaction reads in progress, whether or not it holds the newest xid", async () => {
    const open = await openFor(300);
    assert.deepEqual(await statusOf(open.xid), { identity, status: "in progress" });
    await open.committing;
    const ended = await statusOf(open.xid);
    assert.equal(ended.status, "committed");
  });

  test("an xid the server never assigned, or an answer from another timeline, can't be known: resolved at once", async () => {
    const open = await openFor(0);
    await open.committing;
    // Its history doesn't hold an xid this far ahead: the server was restored to before it, or
    // failed over to a server that never saw it. Waiting would only let another transaction take
    // the id.
    const ahead = String(BigInt(open.xid) + 1_000_000n);
    const answer = await statusOf(ahead);
    assert.deepEqual(answer, { identity: null, status: "unassigned" });
    assert.equal(trustedStatus(answer, identity).status, "unknowable");
    const started = Date.now();
    const resolved = await resolveCommit({ kind: "app" }, null, { identity, xid: ahead });
    assert.equal(resolved.status, "unknown");
    assert.ok(Date.now() - started < 2000, "not polled for the budget");
    // The same server on another timeline (a promoted replica, a point-in-time restore): a status
    // read there is never used, committed or not.
    const otherTimeline = identity.replace(/\/tl:\d+$/u, "/tl:999");
    assert.notEqual(otherTimeline, identity);
    const committed = await resolveCommit({ kind: "app" }, null, {
      identity: otherTimeline,
      xid: open.xid,
    });
    assert.deepEqual(committed.status, "unknown");
    assert.match(
      committed.status === "unknown" ? committed.why : "",
      /another server or timeline/u,
    );
    const trusted = await resolveCommit({ kind: "app" }, null, { identity, xid: open.xid });
    assert.deepEqual(trusted, { status: "committed" });
  });

  test("an answer from a server in recovery is waited for when it is the transaction's server or a replica of it", () => {
    // A server in recovery reads no timeline: only its server part is compared, and its answer is
    // never used (`retry`), only waited out.
    const server = identity.replace(/\/tl:\d+$/u, "");
    assert.deepEqual(trustedStatus({ identity: server, status: "retry" }, identity), {
      status: "retry",
    });
    const other = trustedStatus({ identity: "sys:1", status: "retry" }, identity);
    assert.equal(other.status, "unknowable");
    // Out of recovery, the whole identity must match.
    assert.equal(
      trustedStatus({ identity: server, status: "committed" }, identity).status,
      "unknowable",
    );
  });

  test("a resolution keeps polling an open transaction until its COMMIT lands", async () => {
    const open = await openFor(1000);
    const outcome = await resolveCommit({ kind: "app" }, null, { identity, xid: open.xid });
    await open.committing;
    assert.deepEqual(outcome, { status: "committed" });
  });
});
