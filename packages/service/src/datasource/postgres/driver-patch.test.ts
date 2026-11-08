import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, afterEach, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import postgres from "postgres";

import { dbSuiteSkip } from "../../testing/db-suite";
import type { PgProxy, PgProxyConnection } from "../../testing/pg-proxy";
import { startPgProxy, targetOf } from "../../testing/pg-proxy";
import { timed, until } from "../../testing/timing";

/**
 * The postgres.js patch (`patches/postgres@3.4.9.patch`), through a proxy that breaks
 * connections on cue. A connection the server ended (`pg_terminate_backend`) reconnects clean
 * (H2), also when it ended during the connection's own startup query, before the query waiting
 * for it went out (H3: that query fails, once, and nothing is left unhandled). A pool ended while
 * a connect it scheduled waits opens no connection (H4). A query that failed partway through its
 * rows leaves none of them to the connection's next query (H5). A transaction whose connection
 * was lost sends nothing more, its COMMIT (H6) or ROLLBACK (H7) included, on the connection the
 * pool reconnected for someone else. A query handed to a connection between its socket's error
 * and close fails at once (H8). Each runs against our database and a customer's.
 */
const databases = [
  ["ours", process.env.TEST_POSTGRES_URL],
  ["a customer's", process.env.TEST_DATASOURCE_URL ?? process.env.TEST_POSTGRES_URL],
] as const;
/** A startup message: a new connection. */
const STARTUP = /database\0/u;
/** The array types fetch, the driver's own first query on a new connection. */
const TYPES_FETCH = /typarray/u;

/** A name for a test's sessions (`application_name`), so it finds only its own backends. */
const sessionName = () => `driver-${randomBytes(4).toString("hex")}`;

/** Cuts both sides of `connection`, as a lost connection does. */
const lose = (connection: PgProxyConnection | null) => {
  assert.ok(connection, "the connection was seen");
  connection.client.destroy();
  connection.upstream.destroy();
};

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
  describe(`the patched driver, on ${whose} database`, { skip: dbSuiteSkip }, () => {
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

    /** A scratch table of one int column, dropped once `work` is done. */
    const withScratchTable = async (work: (table: string) => Promise<void>) => {
      const table = `driver_${randomBytes(4).toString("hex")}`;
      await direct.unsafe(`CREATE TABLE ${table} (n int NOT NULL)`);
      try {
        await work(table);
      } finally {
        await direct.unsafe(`DROP TABLE ${table}`);
      }
    };

    const valuesIn = async (table: string) => {
      const rows = await direct.unsafe(`SELECT n FROM ${table} ORDER BY n`);
      return rows.map((row) => Number(row.n));
    };

    /**
     * A transaction on `sql` whose connection is lost after its first statement: the driver fails
     * it at once, but its callback runs on. `meanwhile` runs while it is lost, and says whether the
     * callback then returns (the driver would send COMMIT) or throws (ROLLBACK). Resolves once the
     * callback is done and the driver had its chance to send either.
     */
    const lostTransaction = async (
      sql: postgres.Sql,
      meanwhile: () => Promise<"commit" | "rollback">,
    ) => {
      const marker = `lost-${randomBytes(4).toString("hex")}`;
      let seen: PgProxyConnection | null = null;
      proxy.addRule({
        action: { kind: "observe" },
        match: new RegExp(marker, "u"),
        onFire: (connection) => {
          seen = connection;
        },
        once: true,
      });
      const callback = { done: Promise.resolve<"commit" | "rollback">("commit") };
      const ours = await timed(
        sql.begin(async (tx) => {
          await tx.unsafe(`SELECT '${marker}'`);
          lose(seen);
          callback.done = meanwhile();
          if ((await callback.done) === "rollback") {
            throw new Error("ours fails");
          }
        }),
      );
      await callback.done;
      await sleep(100);
      return ours;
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

    test("H2 a transaction whose backend the server ended leaves nothing for the connection's next query", async () => {
      const name = sessionName();
      const sql = proxied(name);
      try {
        // The server's FATAL (pg_terminate_backend) answers the transaction's statement while it
        // runs, then it closes the connection.
        const statement = "SELECT pg_sleep(5)";
        const lost = sql.begin((tx) => tx.unsafe(statement));
        // Expected before the server ends it: its failure may come before the ending returns.
        const failed = assert.rejects(lost);
        // The statement itself: a new connection's backend is also active during the driver's
        // startup query, and during BEGIN.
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
          // Held longer than anything below takes: the backend waits idle meanwhile, and the
          // server ends it.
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

    test("H6 a lost transaction's COMMIT never lands in the transaction its connection runs next", async () => {
      await withScratchTable(async (table) => {
        const sql = proxied(sessionName());
        try {
          let other = timed(Promise.resolve("none"));
          const ours = await lostTransaction(sql, async () => {
            await sleep(100);
            // The pool reconnects that same connection for this transaction, which then fails:
            // our COMMIT, due once our callback returns, must not commit its first step.
            other = timed(
              sql.begin(async (tx) => {
                await tx.unsafe(`INSERT INTO ${table} VALUES (1)`);
                await sleep(1200);
                throw new Error("the other transaction fails");
              }),
            );
            await sleep(400);
            return "commit";
          });
          const outcome = await other;
          assert.match(String(ours.error), /CONNECTION_CLOSED|CONNECTION_DESTROYED/u);
          assert.match(String(outcome.error), /the other transaction fails/u);
          assert.deepEqual(await valuesIn(table), []);
        } finally {
          await sql.end({ timeout: 1 });
        }
      });
    });

    test("H7 a lost transaction's ROLLBACK never lands in the transaction its connection runs next", async () => {
      await withScratchTable(async (table) => {
        const sql = proxied(sessionName());
        try {
          let other = timed(Promise.resolve("none"));
          await lostTransaction(sql, async () => {
            await sleep(100);
            // Still open when ours fails and its ROLLBACK would go out: that ROLLBACK would undo
            // this transaction's first step, and its second would then autocommit alone.
            other = timed(
              sql.begin(async (tx) => {
                await tx.unsafe(`INSERT INTO ${table} VALUES (1)`);
                await sleep(1500);
                await tx.unsafe(`INSERT INTO ${table} VALUES (2)`);
                return "committed";
              }),
            );
            await sleep(400);
            return "rollback";
          });
          const outcome = await other;
          assert.equal(outcome.error, null, String(outcome.error));
          assert.equal(outcome.value, "committed");
          assert.deepEqual(await valuesIn(table), [1, 2]);
        } finally {
          await sql.end({ timeout: 1 });
        }
      });
    });

    test("H8 a query sent between a connection's error and its close fails at once, never waits forever", async () => {
      // The socket reports the error first and its close a moment later; a caller retrying from
      // its catch handler gets the dead connection in between.
      const sql = proxied(sessionName());
      try {
        await sql.unsafe("SELECT 1");
        const marker = `cut-${randomBytes(4).toString("hex")}`;
        proxy.addRule({ action: { kind: "kill" }, match: new RegExp(marker, "u"), once: true });
        const retries: Promise<unknown>[] = [];
        await sql.unsafe(`SELECT '${marker}'`).catch(() => {
          retries.push(sql.unsafe("SELECT 1"));
        });
        const [retry] = retries;
        assert.ok(retry, "the first query was cut");
        const retried = await timed(Promise.race([retry, sleep(3000, "still waiting after 3 s")]));
        assert.equal(retried.value, null, `the retry ended with ${String(retried.value)}`);
        assert.match(String(retried.error), /CONNECTION_CLOSED/u);
        assert.ok(retried.ms < 1000, `the retry failed after ${retried.ms} ms`);
        const [row] = await sql.unsafe("SELECT 2 AS two");
        assert.equal(row?.two, 2);
      } finally {
        await sql.end({ timeout: 1 });
      }
    });
  });
}
