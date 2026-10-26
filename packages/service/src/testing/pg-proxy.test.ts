import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import postgres from "postgres";

import type { PgProxy } from "./pg-proxy";
import { startPgProxy, targetOf } from "./pg-proxy";

/**
 * The proxy's two quiet failures: a stall (the server's replies stop being read, so a backend
 * sending a large reply blocks in ClientWrite until `tcp_user_timeout` gives up on the peer) and
 * a black hole (nothing passes either way, and neither side learns the other is gone).
 */
const databaseUrl = process.env.TEST_POSTGRES_URL;
const skip = databaseUrl ? false : "TEST_POSTGRES_URL is unset";

/** How a promise settled so far: still pending, or how it ended. */
interface Watched {
  error: Error | null;
  settled: boolean;
}

const watch = (work: Promise<unknown>): Watched => {
  const state: Watched = { error: null, settled: false };
  const settle = async () => {
    try {
      await work;
    } catch (error) {
      state.error = error instanceof Error ? error : new Error(String(error));
    } finally {
      state.settled = true;
    }
  };
  void settle();
  return state;
};

describe("pg-proxy stall and blackhole", { skip }, () => {
  let proxy: PgProxy;
  let direct: postgres.Sql;

  before(async () => {
    proxy = await startPgProxy(targetOf(databaseUrl ?? ""));
    direct = postgres(databaseUrl ?? "", { max: 1, onnotice: () => null });
  });

  after(async () => {
    await direct.end({ timeout: 1 });
    await proxy.close();
  });

  /** The backend serving the session named `name`, as the server sees it (null once it's gone). */
  const backendOf = async (name: string) => {
    const [row] = await direct.unsafe(
      `SELECT pid, state, wait_event FROM pg_stat_activity WHERE application_name = $1`,
      [name],
    );
    return row ? { pid: Number(row.pid), state: row.state, waitEvent: row.wait_event } : null;
  };

  test("a stalled reply blocks the backend in ClientWrite until tcp_user_timeout ends it", async () => {
    const name = `stall-${randomBytes(4).toString("hex")}`;
    const client = postgres(proxy.urlFor(databaseUrl ?? ""), {
      connection: { application_name: name },
      max: 1,
      onnotice: () => null,
    });
    try {
      await client.unsafe("SET tcp_user_timeout = 2000");
      let stalledAt = 0;
      proxy.addRule({
        action: { kind: "stall" },
        match: /stall me/u,
        onFire: () => {
          stalledAt = Date.now();
        },
        once: true,
      });
      // Far more than the socket buffers hold: the backend blocks writing it.
      const reply = watch(
        client.unsafe(`SELECT 'stall me', repeat('x', 1000) FROM generate_series(1, 200000)`),
      );
      let blocked = false;
      for (let wait = 0; wait < 40 && !blocked; wait += 1) {
        await sleep(100);
        const backend = await backendOf(name);
        blocked = backend?.waitEvent === "ClientWrite";
      }
      assert.ok(blocked, "the backend blocks writing its reply");
      assert.equal(reply.settled, false, "the client is still waiting");
      while ((await backendOf(name)) !== null && Date.now() - stalledAt < 10_000) {
        await sleep(100);
      }
      const ended = Date.now() - stalledAt;
      assert.equal(await backendOf(name), null, "the server ended the backend");
      assert.ok(ended < 8000, `the backend ended ${ended} ms after the stall`);
    } finally {
      await client.end({ timeout: 1 });
    }
  });

  test("a black hole passes nothing either way, and tells neither side", async () => {
    const name = `hole-${randomBytes(4).toString("hex")}`;
    const client = postgres(proxy.urlFor(databaseUrl ?? ""), {
      connection: { application_name: name },
      max: 1,
      onnotice: () => null,
    });
    try {
      await client.unsafe("SELECT 1");
      const backend = await backendOf(name);
      assert.ok(backend);
      proxy.addRule({ action: { kind: "blackhole" }, match: /into the hole/u, once: true });
      const query = watch(client.unsafe("SELECT 'into the hole'"));
      await sleep(500);
      assert.equal(query.settled, false, "no reply comes back");
      const waiting = await backendOf(name);
      assert.equal(waiting?.state, "idle", "the statement never reached it");
      // The server ends the session; the client still isn't told.
      await direct.unsafe("SELECT pg_terminate_backend($1)", [backend.pid]);
      await sleep(500);
      assert.equal(await backendOf(name), null);
      assert.equal(query.settled, false, "the client still waits");
      proxy.releaseStuck();
      for (let wait = 0; wait < 20 && !query.settled; wait += 1) {
        await sleep(50);
      }
      assert.match(String(query.error), /CONNECTION_CLOSED|CONNECTION_DESTROYED|ECONNRESET/u);
    } finally {
      await client.end({ timeout: 1 });
    }
  });
});
