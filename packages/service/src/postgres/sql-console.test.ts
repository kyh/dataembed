import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { runInOrder } from "@repo/contract/run-in-order";
import { MAX_SQL_ROWS } from "@repo/contract/sql/sql-schema";
import type postgres from "postgres";
import { z } from "zod";

import { dbSuiteSkip } from "../testing/db-suite.ts";
import { closeSourceAdmin, sourceAdmin, sourceEndpoint } from "../testing/source-database.ts";
import { connectionKindOf, DataSourceError } from "./errors.ts";
import { createSourceHandle } from "./open.ts";
import type { SourceConnection } from "./pool-cache.ts";
import { closeSourcePools, withSideConnection, withSqlTurn } from "./pool-cache.ts";
import { sideConsole } from "./side-console.ts";
import type { SqlRunOptions } from "./sql-console.ts";
import {
  MAX_SQL_CELL_CHARS,
  MAX_SQL_RESULT_CHARS,
  runReadOnlySql,
  SQL_BATCH_ROWS,
  SqlError,
} from "./sql-console.ts";

const countSchema = z.object({ n: z.number() });

const answer = async (value: number) => await Promise.resolve(value);

const connection = () => {
  const { password, ...endpoint } = sourceEndpoint();

  return {
    ...endpoint,
    accessMode: "read_write",
    ca: null,
    cacheKey: `test:${randomUUID()}`,
    maxConnections: 1,
    password: () => password,
    sslMode: "disable",
    statementTimeoutMs: 5000,
    trust: "private",
  } satisfies SourceConnection;
};

describe("the console against a real database", { skip: dbSuiteSkip }, () => {
  const schema = `sql_it_${randomBytes(4).toString("hex")}`;
  const S = `"${schema}"`;
  const OPTIONS: SqlRunOptions = { rowCap: 50, timeoutMs: 5000 };
  let customer: postgres.Sql;

  const raw = async (text: string, options = OPTIONS) =>
    await withSideConnection(
      connection(),
      async (sql) => await runReadOnlySql(sideConsole(sql), text, options),
    );

  const failure = async (text: string, options = OPTIONS) => {
    try {
      await raw(text, options);
    } catch (error) {
      return error;
    }

    throw new assert.AssertionError({ message: `${text} ran` });
  };

  const refusal = async (text: string) => {
    const error = await failure(text);
    assert.ok(error instanceof SqlError, String(error));

    return { code: error.code, message: error.message, position: error.position };
  };

  const countOf = async (table: string) => {
    const [row] = await customer.unsafe(`SELECT count(*)::int AS n FROM ${S}.${table}`);

    return countSchema.parse(row).n;
  };

  before(async () => {
    customer = sourceAdmin();
    await customer.unsafe(`
      CREATE SCHEMA ${S};
      CREATE TABLE ${S}.t (id int PRIMARY KEY, name text, amount numeric(10,2), at timestamptz, tags text[], doc jsonb, ok bool);
      INSERT INTO ${S}.t SELECT g, 'n' || g, g * 1.5, '2026-01-02 03:04:05+00', ARRAY['a', 'b'], '{"k": 1}', g % 2 = 0 FROM generate_series(1, 120) g;
      CREATE SEQUENCE ${S}.seq;
    `);
  });

  after(async () => {
    await customer.unsafe(`DROP SCHEMA IF EXISTS ${S} CASCADE`);
    await closeSourceAdmin();
    await closeSourcePools();
  });

  test("values come back as Postgres writes them, with each column's type", async () => {
    const result = await raw(
      `SELECT id, name, amount, at, tags, doc, ok, NULL::text AS nothing, 1 AS id FROM ${S}.t WHERE id = 2`,
    );

    assert.deepEqual(result.columns, [
      { name: "id", type: "integer" },
      { name: "name", type: "text" },
      { name: "amount", type: "numeric" },
      { name: "at", type: "timestamp with time zone" },
      { name: "tags", type: "text[]" },
      { name: "doc", type: "jsonb" },
      { name: "ok", type: "boolean" },
      { name: "nothing", type: "text" },
      { name: "id", type: "integer" },
    ]);
    assert.deepEqual(result.rows, [
      ["2", "n2", "3.00", "2026-01-02 03:04:05+00", "{a,b}", '{"k": 1}', "t", null, "1"],
    ]);
    assert.equal(result.truncated, false);
    assert.ok(result.durationMs >= 0);
  });

  test("a query with no rows still names its columns", async () => {
    const result = await raw(`SELECT id, name FROM ${S}.t WHERE false`);
    assert.deepEqual(
      result.columns.map((column) => column.name),
      ["id", "name"],
    );
    assert.deepEqual(result.rows, []);
    assert.equal(result.truncated, false);
  });

  test("the row cap reads one row past it, and says there were more", async () => {
    const capped = await raw(`SELECT id FROM ${S}.t ORDER BY id`, { rowCap: 10, timeoutMs: 5000 });
    assert.equal(capped.rows.length, 10);
    assert.deepEqual(capped.rows.at(-1), ["10"]);
    assert.equal(capped.truncated, true);

    const exact = await raw(`SELECT id FROM ${S}.t WHERE id <= 10`, {
      rowCap: 10,
      timeoutMs: 5000,
    });

    assert.equal(exact.rows.length, 10);
    assert.equal(exact.truncated, false);
  });

  test("a long value is cut, and the result says so", async () => {
    const result = await raw(`SELECT repeat('x', ${MAX_SQL_CELL_CHARS + 5}) AS long`);
    assert.equal(result.rows[0]?.[0]?.length, MAX_SQL_CELL_CHARS);
    assert.equal(result.truncated, true);
  });

  test("rows past the character budget are never read", async () => {
    const fit = MAX_SQL_RESULT_CHARS / MAX_SQL_CELL_CHARS;

    const result = await raw(
      `SELECT repeat('x', ${MAX_SQL_CELL_CHARS}) AS wide, pg_sleep(CASE WHEN g > ${fit + SQL_BATCH_ROWS} THEN 30 ELSE 0 END) AS slow FROM generate_series(1, ${MAX_SQL_ROWS}) AS g`,
      { rowCap: MAX_SQL_ROWS, timeoutMs: 5000 },
    );

    assert.deepEqual(result.columns, [
      { name: "wide", type: "text" },
      { name: "slow", type: "void" },
    ]);
    assert.equal(result.rows.length, fit);
    assert.equal(result.truncated, true);
  });

  test("two statements never run: Parse refuses them, one at a time, and the table stays", async () => {
    assert.deepEqual(await refusal(`SELECT 1; DROP TABLE ${S}.t`), {
      code: "42601",
      message: "Run one statement at a time.",
      position: null,
    });

    await runInOrder(
      [`COMMIT; DELETE FROM ${S}.t`, "SELECT ';'; -- and\n SELECT 2"],
      async (text) => {
        const refused = await refusal(text);
        assert.equal(refused.code, "42601", text);
      },
    );

    assert.equal(await countOf("t"), 120);
  });

  test("writes are refused by the read-only transaction, which the message says", async () => {
    assert.deepEqual(await refusal(`DELETE FROM ${S}.t`), {
      code: "25006",
      message: "Only queries that read run here: cannot execute DELETE in a read-only transaction.",
      position: null,
    });

    await runInOrder(
      [
        `WITH d AS (DELETE FROM ${S}.t RETURNING *) SELECT count(*) FROM d`,
        `SELECT nextval('${S}.seq')`,
        `SELECT * FROM ${S}.t FOR UPDATE`,
        `EXPLAIN ANALYZE DELETE FROM ${S}.t`,
      ],
      async (text) => {
        const refused = await refusal(text);
        assert.equal(refused.code, "25006", text);
        assert.match(refused.message, /^Only queries that read run here: /u, text);
      },
    );

    assert.equal(await countOf("t"), 120);
    const [sequence] = await customer.unsafe(`SELECT last_value::int, is_called FROM ${S}.seq`);
    assert.equal(sequence?.is_called, false);
  });

  test("a parameter without its value is refused before anything binds it", async () => {
    assert.deepEqual(await refusal("SELECT $1"), {
      code: "42P02",
      message: "The query reads 1 parameter ($1, …) and params holds 0: give one value for each.",
      position: null,
    });
  });

  test("one source's queries take turns past its pool's size, and a wait gives up", async () => {
    const shared = { ...connection(), maxConnections: 2 };
    let running = 0;
    let most = 0;

    await Promise.all(
      Array.from({ length: 5 }, async () => {
        await withSqlTurn(shared, { waitMs: 5000 }, async (sql) => {
          running += 1;
          most = Math.max(most, running);
          await sql`SELECT pg_sleep(0.05)`;
          running -= 1;
        });
      }),
    );

    assert.equal(most, 2);

    const slow = async () => {
      await withSqlTurn(shared, { waitMs: 5000 }, async (sql) => {
        await sql`SELECT pg_sleep(0.3)`;
      });
    };

    const stopped = new AbortController();
    const held = [slow(), slow()];

    const waiting = withSqlTurn(
      shared,
      { signal: stopped.signal, waitMs: 5000 },
      async () => await answer(1),
    );

    stopped.abort();

    await assert.rejects(waiting, /took too long/u);
    await assert.rejects(
      withSqlTurn(shared, { waitMs: 20 }, async () => await answer(1)),
      /took too long/u,
    );
    await Promise.all(held);
    assert.equal(await withSqlTurn(shared, { waitMs: 20 }, async () => await answer(2)), 2);
  });

  test("params bind $1, $2, … as text, null as NULL", async () => {
    const result = await raw("SELECT $1::date + 1 AS next, $2::text IS NULL AS unset", {
      ...OPTIONS,
      params: ["2026-01-31", null],
    });

    assert.deepEqual(result.rows, [["2026-02-01", "t"]]);
  });

  test("a query of comments alone answers at once, with nothing", async () => {
    const result = await raw("-- nothing to run\n/* yet */");
    assert.deepEqual(result.columns, []);
    assert.deepEqual(result.rows, []);
  });

  test("a COMMIT alone ends nothing of ours: the work is rolled back all the same", async () => {
    const result = await raw("COMMIT");
    assert.deepEqual(result.rows, []);
    assert.equal(await countOf("t"), 120);
  });

  test("a session advisory lock goes with the connection", async () => {
    const key = Number.parseInt(randomBytes(3).toString("hex"), 16);
    await raw(`SELECT pg_advisory_lock(${key})`);
    const taken = await raw(`SELECT 'taken' FROM (SELECT pg_advisory_lock(${key})) AS lock`);
    assert.deepEqual(taken.rows, [["taken"]]);
  });

  test("a session setting goes with the connection too", async () => {
    await raw("SELECT set_config('search_path', 'nowhere', false)");
    const shown = await raw("SHOW search_path");
    assert.notEqual(shown.rows[0]?.[0], "nowhere");
  });

  test("the statement timeout ends a long query", async () => {
    const started = Date.now();
    const error = await failure("SELECT pg_sleep(30)", { rowCap: 1, timeoutMs: 300 });
    assert.ok(error instanceof SqlError, String(error));
    assert.equal(error.code, "57014");
    assert.ok(Date.now() - started < 5000);
  });

  test("stopping a run cancels its statement on the server", async () => {
    const marker = `stopped_${randomBytes(4).toString("hex")}`;
    const started = Date.now();

    const error = await failure(`SELECT pg_sleep(20) AS ${marker}`, {
      rowCap: 1,
      signal: AbortSignal.timeout(300),
      timeoutMs: 30_000,
    });

    assert.ok(error instanceof SqlError, String(error));
    assert.deepEqual(
      { code: error.code, message: error.message },
      {
        code: "57014",
        message: "Stopped.",
      },
    );
    assert.ok(Date.now() - started < 5000);

    const [still] = await customer.unsafe(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE state = 'active' AND query LIKE $1 AND pid <> pg_backend_pid()",
      [`%${marker}%`],
    );

    assert.equal(still?.n, 0);
  });

  test("a run stopped before it starts sends nothing", async () => {
    const error = await failure("SELECT 1", {
      rowCap: 1,
      signal: AbortSignal.abort(),
      timeoutMs: 5000,
    });

    assert.ok(error instanceof SqlError && error.code === "57014", String(error));
  });

  test("an error carries the server's message and its position", async () => {
    const error = await failure(`SELECT nope FROM ${S}.t`);
    assert.ok(error instanceof SqlError, String(error));
    assert.equal(error.code, "42703");
    assert.match(error.message, /nope/u);
    assert.equal(error.position, 8);
    assert.deepEqual(await refusal("\n  SELEC 1"), {
      code: "42601",
      message: 'syntax error at or near "SELEC"',
      position: 4,
    });
  });

  test("through a source, the server refuses a write and runs a read", async () => {
    const source = createSourceHandle(connection());
    await assert.rejects(
      source.sql(`DELETE FROM ${S}.t`, OPTIONS),
      (error: Error) => error instanceof SqlError && error.code === "25006",
    );
    const result = await source.sql(`SELECT count(*) AS n FROM ${S}.t;`, OPTIONS);
    assert.deepEqual(result.rows, [["120"]]);
  });

  test("a source that can't be reached fails as a connection error", async () => {
    const unreachable = { ...connection(), port: 1 };
    const source = createSourceHandle(unreachable);
    await assert.rejects(
      source.sql("SELECT 1", OPTIONS),
      (error: Error) => error instanceof DataSourceError && error.code === "connection",
    );
  });

  test("a server refusing the connection is a connection error, not the query's", async () => {
    const source = createSourceHandle({ ...connection(), database: `missing_${schema}` });
    await assert.rejects(
      source.sql("SELECT 1", OPTIONS),
      (error: Error) => connectionKindOf(error) === "database_not_found",
    );
  });

  test("a script past its reach, by Postgres's own command tag, rolls back before the commit", async () => {
    const source = createSourceHandle(connection());

    await assert.rejects(
      source.sqlScript(
        [
          { from: 0, sql: `UPDATE ${S}.t SET name = 'gone' WHERE id = 1` },
          { from: 50, sql: `CREATE TABLE ${S}.sneaked (id int)` },
        ],
        { ...OPTIONS, reach: "write" },
      ),
      (error: Error) =>
        error instanceof SqlError && error.code === "42501" && error.statement === 1,
    );

    const [left] = await customer.unsafe(
      `SELECT count(*)::int AS n FROM ${S}.t WHERE name = 'gone'`,
    );

    assert.equal(left?.n, 0);
    const [made] = await customer.unsafe(`SELECT to_regclass('${schema}.sneaked') AS made`);
    assert.equal(made?.made, null);
  });

  test("a script stopped part way commits nothing", async () => {
    const source = createSourceHandle(connection());

    await assert.rejects(
      source.sqlScript(
        [
          { from: 0, sql: `UPDATE ${S}.t SET name = 'stopped' WHERE id = 2` },
          { from: 50, sql: "SELECT pg_sleep(20)" },
        ],
        { ...OPTIONS, reach: "write", signal: AbortSignal.timeout(300), timeoutMs: 30_000 },
      ),
      (error: Error) => error instanceof SqlError && error.code === "57014",
    );

    const [left] = await customer.unsafe(
      `SELECT count(*)::int AS n FROM ${S}.t WHERE name = 'stopped'`,
    );

    assert.equal(left?.n, 0);
  });

  test("a script's parameters are refused before anything runs", async () => {
    const source = createSourceHandle(connection());

    await assert.rejects(
      source.sqlScript([{ from: 0, sql: `DELETE FROM ${S}.t WHERE id = $1` }], {
        ...OPTIONS,
        reach: "write",
      }),
      (error: Error) =>
        error instanceof SqlError && error.code === "42P02" && error.statement === 0,
    );

    assert.equal(await countOf("t"), 120);
  });
});
