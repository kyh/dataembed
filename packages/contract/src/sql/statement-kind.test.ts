import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { statementKind } from "./statement-kind.ts";

const kind = (sql: string) => {
  const { class: reach, verb } = statementKind(sql);

  return [reach, verb];
};

describe("statement kinds", () => {
  test("reads change nothing", () => {
    assert.deepEqual(kind("select * from deals"), ["read", "SELECT"]);
    assert.deepEqual(kind("  -- first\n/* x */ VALUES (1)"), ["read", "VALUES"]);
    assert.deepEqual(kind("show search_path"), ["read", "SHOW"]);
    assert.deepEqual(kind("(select 1) union (select 2)"), ["read", "SELECT"]);
    assert.deepEqual(kind("with x as (select 1) select * from x"), ["read", "WITH"]);
    assert.deepEqual(kind("explain update deals set a = 1"), ["read", "EXPLAIN"]);
    assert.deepEqual(kind("explain analyze select 1"), ["read", "EXPLAIN"]);
  });

  test("writes name their verb", () => {
    assert.deepEqual(kind("UPDATE deals SET name = 'x;y'"), ["write", "UPDATE"]);
    assert.deepEqual(kind("delete from deals"), ["write", "DELETE"]);
    assert.deepEqual(kind("insert into deals values (1)"), ["write", "INSERT"]);

    assert.deepEqual(kind("insert into deals values (1) on conflict (id) do update set a = 2"), [
      "write",
      "INSERT",
    ]);

    assert.deepEqual(kind("merge into t using u on t.id = u.id when matched then delete"), [
      "write",
      "MERGE",
    ]);
  });

  test("a WITH that modifies is a write, a locking SELECT a read", () => {
    assert.deepEqual(kind("with x as (update t set a = 1 returning *) select * from x"), [
      "write",
      "UPDATE",
    ]);

    assert.deepEqual(kind("with x as (select 1) delete from t using x"), ["write", "DELETE"]);
    assert.deepEqual(kind("select * from t for update"), ["read", "SELECT"]);
  });

  test("EXPLAIN ANALYZE of a write runs it, so it reaches as far", () => {
    assert.deepEqual(kind("explain analyze delete from t"), ["write", "EXPLAIN ANALYZE DELETE"]);

    assert.deepEqual(kind("explain (analyze, buffers) update t set a = 1"), [
      "write",
      "EXPLAIN ANALYZE UPDATE",
    ]);
  });

  test("the schema and anything else; CREATE OR REPLACE names itself", () => {
    assert.deepEqual(kind("create table t (id int references u on delete cascade)"), [
      "schema",
      "CREATE",
    ]);

    assert.deepEqual(kind("create or replace view v as select 1"), ["schema", "CREATE OR REPLACE"]);

    assert.deepEqual(kind("drop table t"), ["schema", "DROP"]);
    assert.deepEqual(kind("alter table t add column b int"), ["schema", "ALTER"]);
    assert.deepEqual(kind("truncate t"), ["schema", "TRUNCATE"]);
    assert.deepEqual(kind("select a into b from t"), ["schema", "SELECT INTO"]);
    assert.deepEqual(kind("(select a into b from t)"), ["schema", "SELECT INTO"]);
    assert.deepEqual(kind("with x as (select 1 a) (select a into b from x)"), [
      "schema",
      "SELECT INTO",
    ]);
    assert.deepEqual(kind("with x as (select 1 a) select a into b from x"), [
      "schema",
      "SELECT INTO",
    ]);
    assert.deepEqual(kind("do $$ begin delete from t; end $$"), ["schema", "DO"]);
    assert.deepEqual(kind("vacuum t"), ["schema", "VACUUM"]);
  });

  test("transaction control is its own class: a run is its transaction", () => {
    for (const sql of ["begin", "COMMIT", "rollback", "end", "savepoint a", "start transaction"]) {
      assert.equal(statementKind(sql).class, "transaction", sql);
    }

    assert.equal(statementKind("prepare transaction 'x'").class, "transaction");
  });
});
