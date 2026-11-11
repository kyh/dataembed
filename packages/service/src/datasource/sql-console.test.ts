// The server's boundary runs without the pre-check, so each escape reaches the server.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { MAX_SQL_ROWS } from "@repo/contract/sql/sql-schema";
import type postgres from "postgres";

import { customerAdmin, closeCustomerAdmin, customerEndpoint } from "../testing/customer-database";
import { dbSuiteSkip } from "../testing/db-suite";
import { DataSourceError } from "./errors";
import { createExternalSource } from "./open";
import type { ExternalConnection } from "./pool-cache";
import { closeExternalPools, withSideConnection } from "./pool-cache";
import type { SqlRunOptions } from "./sql-console";
import {
  assertSingleReadStatement,
  MAX_SQL_CELL_CHARS,
  MAX_SQL_RESULT_CHARS,
  runReadOnlySql,
  SQL_BATCH_ROWS,
  SqlError,
} from "./sql-console";

const refusal = (text: string) => {
  try {
    assertSingleReadStatement(text);
  } catch (error) {
    assert.ok(error instanceof SqlError, String(error));
    return { code: error.code, position: error.position };
  }
  return null;
};

describe("the pre-check", () => {
  test("reads pass, with comments, a trailing semicolon and any case", () => {
    for (const text of [
      "SELECT 1",
      "select 1;",
      "  -- the count\nselect count(*) from deals ;  ",
      "/* a /* nested */ comment */ SELECT 1",
      "WITH d AS (SELECT 1) SELECT * FROM d",
      "VALUES (1), (2)",
      "TABLE deals",
      "EXPLAIN SELECT 1",
      "show search_path",
      "SELECT ';', 'it''s; fine', \"semi;colon\" FROM t",
      "SELECT E'a\\'; DROP TABLE t; --' AS x",
      "SELECT $$; DELETE FROM t$$, $tag$ $1 ; $tag$",
      "SELECT price$1 FROM t",
      "(SELECT 1) UNION (SELECT 2)",
    ]) {
      assert.equal(refusal(text), null, text);
    }
  });

  test("a second statement is refused at its semicolon, wherever it hides", () => {
    assert.deepEqual(refusal("SELECT 1; DROP TABLE t"), { code: "42601", position: 9 });
    assert.deepEqual(refusal("SELECT 1;; COMMIT"), { code: "42601", position: 9 });
    assert.deepEqual(refusal("SELECT 'a';\n/* */ DELETE FROM t"), { code: "42601", position: 11 });
    assert.deepEqual(refusal("SELECT $$x$$; COMMIT"), { code: "42601", position: 13 });
  });

  test("only reads start a statement", () => {
    assert.deepEqual(refusal("DELETE FROM t"), { code: "25006", position: 1 });
    assert.deepEqual(refusal("  -- hi\n COMMIT; DELETE FROM t"), { code: "25006", position: 10 });
    assert.equal(refusal("SET search_path = x")?.code, "25006");
    assert.equal(refusal("do $$ begin end $$")?.code, "25006");
  });

  test("what starts no statement is a syntax error, not a write refused", () => {
    assert.deepEqual(refusal("SELEC 1"), { code: "42601", position: 1 });
    assert.deepEqual(refusal("'SELECT' 1"), { code: "42601", position: 1 });
    assert.throws(() => assertSingleReadStatement("\n  Selec 1"), {
      message:
        "Selec doesn't start a query: start with SELECT, WITH, VALUES, TABLE, EXPLAIN or SHOW.",
      position: 4,
    });
  });

  test("blank text, and parameters, are refused", () => {
    assert.deepEqual(refusal(""), { code: "42601", position: null });
    assert.deepEqual(refusal(" -- nothing\n ;"), { code: "42601", position: null });
    assert.deepEqual(refusal("SELECT $1"), { code: "42601", position: 8 });
  });

  test("positions count characters, as Postgres does", () => {
    assert.deepEqual(refusal("SELECT '😀'; SELECT 1"), { code: "42601", position: 11 });
  });
});

const connection = (): ExternalConnection => {
  const { password, ...endpoint } = customerEndpoint();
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
  };
};

describe("the console against a real database", { skip: dbSuiteSkip }, () => {
  const schema = `sql_it_${randomBytes(4).toString("hex")}`;
  const S = `"${schema}"`;
  const OPTIONS: SqlRunOptions = { rowCap: 50, timeoutMs: 5000 };
  let customer: postgres.Sql;

  const raw = (text: string, options = OPTIONS) =>
    withSideConnection(connection(), (sql) => runReadOnlySql(sql, text, options));

  const failure = async (text: string, options = OPTIONS) => {
    try {
      await raw(text, options);
    } catch (error) {
      return error;
    }
    assert.fail(`${text} ran`);
  };

  const sqlState = async (text: string) => {
    const error = await failure(text);
    assert.ok(error instanceof SqlError, String(error));
    return error.code;
  };

  const countOf = async (table: string) => {
    const [row] = await customer.unsafe(`SELECT count(*)::int AS n FROM ${S}.${table}`);
    return row?.n;
  };

  before(async () => {
    customer = customerAdmin();
    await customer.unsafe(`
      CREATE SCHEMA ${S};
      CREATE TABLE ${S}.t (id int PRIMARY KEY, name text, amount numeric(10,2), at timestamptz, tags text[], doc jsonb, ok bool);
      INSERT INTO ${S}.t SELECT g, 'n' || g, g * 1.5, '2026-01-02 03:04:05+00', ARRAY['a', 'b'], '{"k": 1}', g % 2 = 0 FROM generate_series(1, 120) g;
      CREATE SEQUENCE ${S}.seq;
    `);
  });

  after(async () => {
    await customer.unsafe(`DROP SCHEMA IF EXISTS ${S} CASCADE`);
    await closeCustomerAdmin();
    await closeExternalPools();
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
    // A row past the batch that crossed the budget would sleep past the timeout.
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

  test("two statements never run: Parse refuses them, and the table stays", async () => {
    assert.equal(await sqlState(`SELECT 1; DROP TABLE ${S}.t`), "42601");
    assert.equal(await sqlState(`COMMIT; DELETE FROM ${S}.t`), "42601");
    assert.equal(await countOf("t"), 120);
  });

  test("writes are refused by the read-only transaction", async () => {
    assert.equal(
      await sqlState(`WITH d AS (DELETE FROM ${S}.t RETURNING *) SELECT count(*) FROM d`),
      "25006",
    );
    assert.equal(await sqlState(`SELECT nextval('${S}.seq')`), "25006");
    assert.equal(await sqlState(`SELECT * FROM ${S}.t FOR UPDATE`), "25006");
    assert.equal(await sqlState(`EXPLAIN ANALYZE DELETE FROM ${S}.t`), "25006");
    assert.equal(await countOf("t"), 120);
    const [sequence] = await customer.unsafe(`SELECT last_value::int, is_called FROM ${S}.seq`);
    assert.equal(sequence?.is_called, false);
  });

  test("a COMMIT alone ends nothing of ours: the work is rolled back all the same", async () => {
    const result = await raw("COMMIT");
    assert.deepEqual(result.rows, []);
    assert.equal(await countOf("t"), 120);
  });

  test("a session advisory lock goes with the connection", async () => {
    const key = Number.parseInt(randomBytes(3).toString("hex"), 16);
    await raw(`SELECT pg_advisory_lock(${key})`);
    // A second run waits for it at most the lock timeout: it gets it once the first is gone.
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

  test("an error carries the server's message and its position", async () => {
    const error = await failure(`SELECT nope FROM ${S}.t`);
    assert.ok(error instanceof SqlError, String(error));
    assert.equal(error.code, "42703");
    assert.match(error.message, /nope/u);
    assert.equal(error.position, 8);
  });

  test("through a source: the pre-check answers first, then the server", async () => {
    const source = createExternalSource(connection());
    await assert.rejects(
      source.sql(`DELETE FROM ${S}.t`, OPTIONS),
      (error: Error) => error instanceof SqlError && error.code === "25006",
    );
    const result = await source.sql(`SELECT count(*) AS n FROM ${S}.t;`, OPTIONS);
    assert.deepEqual(result.rows, [["120"]]);
  });

  test("a source that can't be reached fails as a connection error", async () => {
    const unreachable = { ...connection(), port: 1 };
    const source = createExternalSource(unreachable);
    await assert.rejects(
      source.sql("SELECT 1", OPTIONS),
      (error: Error) => error instanceof DataSourceError && error.code === "connection",
    );
  });

  test("a server refusing the connection is a connection error, not the query's", async () => {
    const source = createExternalSource({ ...connection(), database: `missing_${schema}` });
    await assert.rejects(
      source.sql("SELECT 1", OPTIONS),
      (error: Error) =>
        error instanceof DataSourceError && error.connectionKind === "database_not_found",
    );
  });
});
