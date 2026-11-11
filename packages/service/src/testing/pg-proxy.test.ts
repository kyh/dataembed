import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import postgres from "postgres";

import type { PgProxy } from "./pg-proxy";
import { COMMIT, startPgProxy, targetOf } from "./pg-proxy";
import { until } from "./timing";

const databaseUrl = process.env.TEST_POSTGRES_URL;
const skip = databaseUrl ? false : "TEST_POSTGRES_URL is unset";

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

describe("pg-proxy stall, blackhole and lost replies", { skip }, () => {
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

  const backendOf = async (name: string) => {
    const [row] = await direct.unsafe(
      `SELECT pid, state, wait_event FROM pg_stat_activity WHERE application_name = $1`,
      [name],
    );
    return row ? { pid: Number(row.pid), state: row.state, waitEvent: row.wait_event } : null;
  };

  test("a stalled reply blocks the backend in ClientWrite until tcp_user_timeout ends it, where the server has it", async () => {
    const name = `stall-${randomBytes(4).toString("hex")}`;
    const client = postgres(proxy.urlFor(databaseUrl ?? ""), {
      connection: { application_name: name },
      max: 1,
      onnotice: () => null,
    });
    try {
      await client.unsafe("SET tcp_user_timeout = 2000");
      // A server built without TCP_USER_TIMEOUT (macOS) takes the setting and reads it back as 0.
      const [setting] = await client.unsafe(
        "SELECT current_setting('tcp_user_timeout') <> '0' AS honored",
      );
      const honored = setting?.honored === true;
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
      await until(
        async () => {
          const backend = await backendOf(name);
          return backend?.waitEvent === "ClientWrite";
        },
        "the backend blocks writing its reply",
        4000,
      );
      assert.equal(reply.settled, false, "the client is still waiting");
      if (honored) {
        await until(
          async () => (await backendOf(name)) === null,
          "the server ended the backend",
          10_000,
        );
        const ended = Date.now() - stalledAt;
        assert.ok(ended < 8000, `the backend ended ${ended} ms after the stall`);
      } else {
        await sleep(4000);
        const backend = await backendOf(name);
        assert.equal(backend?.waitEvent, "ClientWrite", "nothing else ends it");
        proxy.releaseStuck();
      }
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
      await until(() => query.settled, "the client learns the connection is gone", 1000);
      assert.match(String(query.error), /CONNECTION_CLOSED|CONNECTION_DESTROYED|ECONNRESET/u);
    } finally {
      await client.end({ timeout: 1 });
    }
  });

  test("a lost reply: the statement takes effect before the client is cut", async () => {
    const table = `lost_${randomBytes(4).toString("hex")}`;
    const client = postgres(proxy.urlFor(databaseUrl ?? ""), { max: 1, onnotice: () => null });
    try {
      await direct.unsafe(`CREATE TABLE ${table} (id int)`);
      proxy.addRule({ action: { kind: "loseReply" }, match: COMMIT, once: true });
      await assert.rejects(
        client.begin((tx) => tx.unsafe(`INSERT INTO ${table} VALUES (1)`)),
        /CONNECTION_CLOSED|CONNECTION_DESTROYED|ECONNRESET/u,
      );
      const rows = await direct.unsafe(`SELECT id FROM ${table}`);
      assert.equal(rows.length, 1, "committed by the time the client learns");
    } finally {
      await client.end({ timeout: 1 });
      await direct.unsafe(`DROP TABLE IF EXISTS ${table}`);
    }
  });
});
