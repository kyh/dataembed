import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import postgres from "postgres";

import type { PgProxy } from "../../testing/pg-proxy";
import { startPgProxy, targetOf } from "../../testing/pg-proxy";

/**
 * The postgres.js patch (`patches/postgres@3.4.9.patch`), through a proxy that shows what the
 * driver sends: a statement with parameters goes in two halves, and inside a transaction the
 * first half ends with Sync, so a server left without the second half (its client gone, a proxy
 * holding its side open) waits idle in transaction, where the idle timeout ends it (H1, G2b).
 * Outside a transaction the first half still ends with Flush. Results and errors are unchanged. And
 * a connection the server ended (`pg_terminate_backend`, as `endSession` does) reconnects clean (H2).
 * Each runs against our database and a customer's.
 */
const databases = [
  ["ours", process.env.TEST_POSTGRES_URL],
  ["a customer's", process.env.TEST_DATASOURCE_URL ?? process.env.TEST_POSTGRES_URL],
] as const;
const skip = process.env.TEST_POSTGRES_URL ? false : "TEST_POSTGRES_URL is unset";

/** The protocol's Sync and Flush messages, as the proxy sees them (latin1). */
const SYNC = "S\0\0\0\u0004";
const FLUSH = "H\0\0\0\u0004";

for (const [whose, url = ""] of databases) {
  describe(`the driver's two halves, on ${whose} database`, { skip }, () => {
    let proxy: PgProxy;
    let direct: postgres.Sql;
    const name = `driver-${randomBytes(4).toString("hex")}`;

    /** A pool of one through the proxy, its sessions named `name`. */
    const proxied = () =>
      postgres(proxy.urlFor(url), {
        connection: { application_name: name },
        max: 1,
        onnotice: () => null,
      });

    /** How the first half of `statement` ended, each time it was sent. */
    const firstHalfEnds = (statement: RegExp) => {
      const ends: string[] = [];
      proxy.addRule({
        action: { kind: "observe" },
        match: statement,
        onFire: (connection) => {
          ends.push(connection.transaction.slice(-5));
        },
      });
      return ends;
    };

    /** The session's backend as the server sees it (null once it's gone). */
    const backend = async () => {
      const [row] = await direct.unsafe(
        "SELECT pid, state FROM pg_stat_activity WHERE application_name = $1",
        [name],
      );
      return row ? { pid: Number(row.pid), state: String(row.state) } : null;
    };

    before(async () => {
      proxy = await startPgProxy(targetOf(url));
      direct = postgres(url, { max: 1, onnotice: () => null });
    });

    after(async () => {
      await direct.end({ timeout: 1 });
      await proxy.close();
    });

    test("H1 Sync ends the first half inside a transaction, Flush outside; results and errors as before", async () => {
      const sql = proxied();
      try {
        const ends = firstHalfEnds(/SELECT \$1::int \+ 1/u);
        const inside = await sql.begin((tx) => tx.unsafe("SELECT $1::int + 1 AS n", [1]));
        const outside = await sql.unsafe("SELECT $1::int + 1 AS n", [41]);
        assert.deepEqual([inside[0]?.n, outside[0]?.n], [2, 42]);
        assert.deepEqual(ends, [SYNC, FLUSH]);
        proxy.clearRules();

        // A Parse error and an Execute error, inside a transaction and out: the same errors, and
        // the connection goes on.
        for (const run of [
          (query: string, value: number) => sql.begin((tx) => tx.unsafe(query, [value])),
          (query: string, value: number) => sql.unsafe(query, [value]),
        ]) {
          await assert.rejects(run("SELEC $1::int", 1), { code: "42601" });
          await assert.rejects(run("SELECT 1 / $1::int AS n", 0), { code: "22012" });
          const [row] = await run("SELECT $1::int * 2 AS n", 21);
          assert.equal(row?.n, 42);
        }
      } finally {
        await sql.end({ timeout: 1 });
      }
    });

    test("H2 a transaction whose backend the server ended leaves nothing for the connection's next query", async () => {
      const sql = proxied();
      try {
        // The server's FATAL (pg_terminate_backend) answers the statement in flight, then it
        // closes the connection: the statement fails, and the reconnected connection starts clean.
        const lost = sql.begin((tx) => tx.unsafe("SELECT pg_sleep(5)"));
        const running = async () => {
          const session = await backend();
          return session?.state === "active";
        };
        while (!(await running())) {
          await sleep(20);
        }
        await direct.unsafe(
          "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = $1",
          [name],
        );
        await assert.rejects(lost);
        const [row] = await sql.unsafe("SELECT 1 AS n");
        assert.equal(row?.n, 1);
      } finally {
        await sql.end({ timeout: 1 });
      }
    });

    test("G2b a transaction whose second half never arrives waits idle in transaction, and its idle timeout ends it", async () => {
      const sql = proxied();
      try {
        // The second half (Bind, Execute) is dropped with the client's side of the connection;
        // the server keeps its side.
        proxy.addRule({ action: { kind: "killClient" }, match: /second half/u, once: true });
        const lost = sql.begin(async (tx) => {
          await tx.unsafe(
            "SELECT set_config('idle_in_transaction_session_timeout', '1000', true), pg_advisory_xact_lock(4242, 1)",
          );
          await tx.unsafe("SELECT $1::text AS v", ["second half"]);
        });
        await assert.rejects(lost);
        const orphan = await backend();
        assert.equal(orphan?.state, "idle in transaction");
        const cutAt = Date.now();
        while ((await backend()) !== null) {
          assert.ok(Date.now() - cutAt < 2000, "ended within its idle timeout and a second");
          await sleep(50);
        }
        const [free] = await direct.unsafe(
          "SELECT pg_try_advisory_lock(4242, 1) AS taken, pg_advisory_unlock(4242, 1) AS released",
        );
        assert.equal(free?.taken, true, "its lock is free");
      } finally {
        await sql.end({ timeout: 1 });
      }
    });
  });
}
