import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, afterEach, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import postgres from "postgres";

import { dbSuiteSkip } from "../../testing/db-suite";
import type { PgProxy } from "../../testing/pg-proxy";
import { startPgProxy, targetOf } from "../../testing/pg-proxy";
import { until } from "../../testing/timing";

/**
 * The postgres.js patch (`patches/postgres@3.4.9.patch`), through a proxy that shows what the
 * driver sends: a statement with parameters goes in two halves, and inside a transaction the
 * first half ends with Sync, so a server left without the second half (its client gone, a proxy
 * holding its side open) waits idle in transaction, where the idle timeout ends it (H1, G2b).
 * Outside a transaction the first half still ends with Flush. Results and errors are unchanged. A
 * connection the server ended (`pg_terminate_backend`, as `endSession` does) reconnects clean
 * (H2), also when it ended during the connection's own startup query, before the query waiting
 * for it went out (H3: that query fails, once, and nothing is left unhandled). A pool ended while
 * a connect it scheduled waits opens no connection (H4). A query that failed partway through its
 * rows leaves none of them to the connection's next query (H5). Each runs against our database
 * and a customer's.
 */
const databases = [
  ["ours", process.env.TEST_POSTGRES_URL],
  ["a customer's", process.env.TEST_DATASOURCE_URL ?? process.env.TEST_POSTGRES_URL],
] as const;
/** The protocol's Sync and Flush messages, as the proxy sees them (latin1). */
const SYNC = "S\0\0\0\u0004";
const FLUSH = "H\0\0\0\u0004";
/** A startup message: a new connection. */
const STARTUP = /database\0/u;
/** The array types fetch, the driver's own first query on a new connection. */
const TYPES_FETCH = /typarray/u;

/** A name for a test's sessions (`application_name`), so it finds only its own backends. */
const sessionName = () => `driver-${randomBytes(4).toString("hex")}`;

/** What `work` left unhandled (rejections nobody caught) while it ran. */
const unhandledDuring = async (work: () => Promise<void>) => {
  const unhandled: unknown[] = [];
  const collect = (cause: unknown) => {
    unhandled.push(cause);
  };
  process.on("unhandledRejection", collect);
  try {
    await work();
  } finally {
    process.off("unhandledRejection", collect);
  }
  return unhandled;
};

for (const [whose, url = ""] of databases) {
  describe(`the driver's two halves, on ${whose} database`, { skip: dbSuiteSkip }, () => {
    let proxy: PgProxy;
    let direct: postgres.Sql;

    /** A pool of one through the proxy, its sessions named `name`. */
    const proxied = (name: string, options: postgres.Options<Record<string, never>> = {}) =>
      postgres(proxy.urlFor(url), {
        connection: { application_name: name },
        max: 1,
        onnotice: () => null,
        ...options,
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

    /** The backends of sessions named `name`, as the server sees them. */
    const backends = async (name: string) => {
      const rows = await direct.unsafe(
        "SELECT pid, state, query FROM pg_stat_activity WHERE application_name = $1",
        [name],
      );
      return rows.map((row) => ({
        pid: Number(row.pid),
        query: String(row.query),
        state: String(row.state),
      }));
    };

    before(async () => {
      proxy = await startPgProxy(targetOf(url));
      direct = postgres(url, { max: 1, onnotice: () => null });
    });

    afterEach(() => {
      proxy.clearRules();
    });

    after(async () => {
      await direct.end({ timeout: 1 });
      await proxy.close();
    });

    test("H1 Sync ends the first half inside a transaction, Flush outside; results and errors as before", async () => {
      const sql = proxied(sessionName());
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
      const name = sessionName();
      const sql = proxied(name);
      try {
        // The server's FATAL (pg_terminate_backend) answers the transaction's statement while it
        // runs, then it closes the connection: the transaction fails, and the reconnected
        // connection starts clean.
        const statement = "SELECT pg_sleep(5)";
        const lost = sql.begin((tx) => tx.unsafe(statement));
        // Expected before the server ends it: its failure may come before the ending returns.
        const failed = assert.rejects(lost);
        // The statement itself (a new connection's backend is also active during the driver's
        // startup query, and during BEGIN).
        let pid = 0;
        await until(async () => {
          const running = await backends(name);
          pid = running.find((row) => row.state === "active" && row.query === statement)?.pid ?? 0;
          return pid > 0;
        }, "the transaction's statement runs");
        await direct.unsafe("SELECT pg_terminate_backend($1)", [pid]);
        await failed;
        const [row] = await sql.unsafe("SELECT 1 AS n");
        assert.equal(row?.n, 1);
      } finally {
        await sql.end({ timeout: 1 });
      }
    });

    test("H3a the server ending a connection during its startup query fails the query waiting for it with its error, once; the next query runs on a clean connection", async () => {
      const name = sessionName();
      const sql = proxied(name);
      try {
        const unhandled = await unhandledDuring(async () => {
          // The driver's startup query is held at the proxy, longer than anything below takes:
          // the backend waits idle meanwhile, and the server ends it.
          const held = { at: 0 };
          proxy.addRule({
            action: { kind: "delay", ms: 3000 },
            match: TYPES_FETCH,
            onFire: () => {
              held.at = Date.now();
            },
            once: true,
          });
          const first = sql.unsafe("SELECT 1 AS n");
          const failed = assert.rejects(first, { code: "57P01" });
          await until(() => held.at > 0, "the startup query is held");
          await direct.unsafe(
            "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = $1",
            [name],
          );
          await failed;
          const [row] = await sql.unsafe("SELECT 2 AS n");
          assert.equal(row?.n, 2);
        });
        assert.deepEqual(unhandled, [], "the startup query's own failure is handled");
      } finally {
        await sql.end({ timeout: 1 });
      }
    });

    test("H3b a connection lost during its startup query fails the query waiting for it, once; the next query runs on a clean connection", async () => {
      const sql = proxied(sessionName());
      try {
        const unhandled = await unhandledDuring(async () => {
          proxy.addRule({ action: { kind: "kill" }, match: TYPES_FETCH, once: true });
          await assert.rejects(sql.unsafe("SELECT 1 AS n"));
          const [row] = await sql.unsafe("SELECT 2 AS n");
          assert.equal(row?.n, 2);
        });
        assert.deepEqual(unhandled, [], "the startup query's own failure is handled");
      } finally {
        await sql.end({ timeout: 1 });
      }
    });

    test("H4 a pool ended while a connect it scheduled waits opens no connection", async () => {
      const name = sessionName();
      // After a failed connect, the next one waits a second.
      const sql = proxied(name, { backoff: () => 1, fetch_types: false });
      const startups = { count: 0 };
      proxy.addRule({
        action: { kind: "observe" },
        match: STARTUP,
        onFire: () => {
          startups.count += 1;
        },
      });
      proxy.addRule({ action: { kind: "kill" }, match: STARTUP, once: true });
      try {
        // Two queries on a pool of one: the second waits for the connection, whose connect
        // fails, so the pool schedules another for it; the pool ends before that one runs.
        const first = sql.unsafe("SELECT 1");
        const second = sql.unsafe("SELECT 2");
        await assert.rejects(first);
        await sql.end({ timeout: 0 });
        await assert.rejects(second);
        // Twice the backoff: a connect still scheduled would have run by now.
        await sleep(2000);
        assert.equal(startups.count, 1, "no connect after the pool ended");
        assert.deepEqual(await backends(name), []);
      } finally {
        await sql.end({ timeout: 0 });
      }
    });

    test("H5 a query that fails partway through its rows leaves none of them to the connection's next query", async () => {
      const sql = proxied(sessionName());
      try {
        // Two rows arrive before the third fails (division by zero).
        await assert.rejects(
          sql.unsafe(
            "SELECT CASE WHEN i < 3 THEN i ELSE 1 / (i - 3) END AS n FROM generate_series(1, 5) AS i",
          ),
          { code: "22012" },
        );
        assert.deepEqual([...(await sql.unsafe("SELECT 1 AS n"))], [{ n: 1 }]);
      } finally {
        await sql.end({ timeout: 1 });
      }
    });

    test("G2b a transaction whose second half never arrives waits idle in transaction, and its idle timeout ends it", async () => {
      const name = sessionName();
      const sql = proxied(name);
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
        const [orphan] = await backends(name);
        assert.equal(orphan?.state, "idle in transaction");
        await until(
          async () => {
            const left = await backends(name);
            return left.length === 0;
          },
          "ended within its idle timeout and a second",
          2000,
        );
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
