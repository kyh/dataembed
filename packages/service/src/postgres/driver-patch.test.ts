/* oxlint-disable landmines-structure/colocated-tests -- it tests the patched postgres driver in patches/, outside src, through testing/pg-proxy */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { after, afterEach, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { runInOrder } from "@repo/contract/run-in-order";
import postgres from "postgres";

import { dbSuiteSkip } from "../testing/db-suite.ts";
import { testDataSourceUrl, testPostgresUrl } from "../testing/env.ts";
import type { PgProxy, PgProxyConnection } from "../testing/pg-proxy.ts";
import { startPgProxy, targetOf } from "../testing/pg-proxy.ts";
import { timed, until } from "../testing/timing.ts";

const databases = [
  ["ours", testPostgresUrl()],
  ["a customer's", testDataSourceUrl()],
] as const;

const STARTUP = /database\0/u;
const TYPES_FETCH = /typarray/u;

const sessionName = () => `driver-${randomBytes(4).toString("hex")}`;

const lose = (connection: PgProxyConnection | null) => {
  assert.ok(connection, "the connection was seen");
  connection.client.destroy();
  connection.upstream.destroy();
};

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

    const proxied = (name: string, options: postgres.Options<Record<string, never>> = {}) =>
      postgres(proxy.urlFor(url), {
        connection: { application_name: name },
        max: 1,
        onnotice: () => {},
        ...options,
      });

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
      direct = postgres(url, { max: 1, onnotice: () => {} });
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
        const statement = "SELECT pg_sleep(5)";
        const lost = sql.begin(async (tx) => await tx.unsafe(statement));
        const failed = assert.rejects(lost);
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
        const first = sql.unsafe("SELECT 1");
        const second = sql.unsafe("SELECT 2");
        await assert.rejects(first);
        await sql.end({ timeout: 0 });
        await assert.rejects(second);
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

    test("H9 a cursor over a query of comments alone ends at once, with no rows", async () => {
      const sql = proxied(sessionName());

      try {
        const batches: unknown[] = [];

        const ended = await timed(
          Promise.race([
            sql.unsafe("-- nothing").cursor(10, (batch) => {
              batches.push(batch);
            }),
            sleep(3000, "still waiting after 3 s"),
          ]),
        );

        assert.equal(ended.error, null);
        assert.notEqual(ended.value, "still waiting after 3 s");
        assert.deepEqual(batches, []);
        const [row] = await sql.unsafe("SELECT 3 AS three");
        assert.equal(row?.three, 3);
      } finally {
        await sql.end({ timeout: 1 });
      }
    });

    test("H10 a COPY FROM STDIN the server refuses fails its stream with the error; the connection runs on", async () => {
      await withScratchTable(async (table) => {
        const sql = proxied(sessionName());

        try {
          await runInOrder(["1\nnot a number\n", `1\n${"2\n".repeat(20_000)}x\n`], async (rows) => {
            const copied = await timed(
              Promise.race([
                sql.begin(async (tx) => {
                  const writing = await tx.unsafe(`COPY ${table} (n) FROM STDIN`).writable();
                  await pipeline(Readable.from([Buffer.from(rows)]), writing);
                }),
                sleep(3000, "still waiting after 3 s"),
              ]),
            );

            assert.match(String(copied.error), /invalid input syntax for type integer/u);
          });

          assert.deepEqual(await valuesIn(table), []);
          const [row] = await sql.unsafe("SELECT 4 AS four");
          assert.equal(row?.four, 4);
        } finally {
          await sql.end({ timeout: 1 });
        }
      });
    });
  });
}
