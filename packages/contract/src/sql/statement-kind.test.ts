import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { commandClass, statementKind, widestClass } from "./statement-kind.ts";

const kind = (sql: string) => {
  const { class: reach, confirm, verb } = statementKind(sql);

  return [reach, verb, confirm];
};

describe("statement kinds", () => {
  test("reads change nothing and ask nothing", () => {
    assert.deepEqual(kind("select * from deals"), ["read", "SELECT", false]);
    assert.deepEqual(kind("  -- first\n/* x */ VALUES (1)"), ["read", "VALUES", false]);
    assert.deepEqual(kind("show search_path"), ["read", "SHOW", false]);
    assert.deepEqual(kind("(select 1) union (select 2)"), ["read", "SELECT", false]);
    assert.deepEqual(kind("with x as (select 1) select * from x"), ["read", "WITH", false]);
    assert.deepEqual(kind("explain update deals set a = 1"), ["read", "EXPLAIN", false]);
    assert.deepEqual(kind("explain analyze select 1"), ["read", "EXPLAIN", false]);
  });

  test("writes name their verb; an insert asks only when it updates on conflict", () => {
    assert.deepEqual(kind("UPDATE deals SET name = 'x;y'"), ["write", "UPDATE", true]);
    assert.deepEqual(kind("delete from deals"), ["write", "DELETE", true]);
    assert.deepEqual(kind("insert into deals values (1)"), ["write", "INSERT", false]);

    assert.deepEqual(kind("insert into deals values (1) on conflict (id) do update set a = 2"), [
      "write",
      "INSERT",
      true,
    ]);

    assert.deepEqual(kind("merge into t using u on t.id = u.id when matched then delete"), [
      "write",
      "MERGE",
      true,
    ]);
  });

  test("a WITH that modifies is a write, a locking SELECT a read", () => {
    assert.deepEqual(kind("with x as (update t set a = 1 returning *) select * from x"), [
      "write",
      "UPDATE",
      true,
    ]);

    assert.deepEqual(kind("with x as (select 1) delete from t using x"), ["write", "DELETE", true]);
    assert.deepEqual(kind("select * from t for update"), ["read", "SELECT", false]);
  });

  test("EXPLAIN ANALYZE of a write runs it, so it reaches as far", () => {
    assert.deepEqual(kind("explain analyze delete from t"), [
      "write",
      "EXPLAIN ANALYZE DELETE",
      true,
    ]);

    assert.deepEqual(kind("explain (analyze, buffers) update t set a = 1"), [
      "write",
      "EXPLAIN ANALYZE UPDATE",
      true,
    ]);
  });

  test("the schema and anything else; CREATE asks only when it replaces", () => {
    assert.deepEqual(kind("create table t (id int references u on delete cascade)"), [
      "schema",
      "CREATE",
      false,
    ]);

    assert.deepEqual(kind("create or replace view v as select 1"), [
      "schema",
      "CREATE OR REPLACE",
      true,
    ]);

    assert.deepEqual(kind("drop table t"), ["schema", "DROP", true]);
    assert.deepEqual(kind("alter table t add column b int"), ["schema", "ALTER", true]);
    assert.deepEqual(kind("truncate t"), ["schema", "TRUNCATE", true]);
    assert.deepEqual(kind("select a into b from t"), ["schema", "SELECT INTO", false]);
    assert.deepEqual(kind("(select a into b from t)"), ["schema", "SELECT INTO", false]);
    assert.deepEqual(kind("with x as (select 1 a) (select a into b from x)"), [
      "schema",
      "SELECT INTO",
      false,
    ]);
    assert.deepEqual(kind("with x as (select 1 a) select a into b from x"), [
      "schema",
      "SELECT INTO",
      false,
    ]);
    assert.deepEqual(kind("do $$ begin delete from t; end $$"), ["schema", "DO", true]);
    assert.deepEqual(kind("vacuum t"), ["schema", "VACUUM", true]);
  });

  test("transaction control is its own class: a run is its transaction", () => {
    for (const sql of ["begin", "COMMIT", "rollback", "end", "savepoint a", "start transaction"]) {
      assert.equal(statementKind(sql).class, "transaction", sql);
    }

    assert.equal(statementKind("prepare transaction 'x'").class, "transaction");
  });

  test("the widest class wins, and command tags classify alike", () => {
    assert.equal(widestClass([]), "read");
    assert.equal(widestClass(["read", "write", "read"]), "write");
    assert.equal(widestClass(["write", "schema"]), "schema");
    assert.equal(commandClass("UPDATE 3"), "write");
    assert.equal(commandClass("INSERT 0 1"), "write");
    assert.equal(commandClass("SELECT 2"), "read");
    assert.equal(commandClass("CREATE TABLE"), "schema");
    assert.equal(commandClass("COMMIT"), "transaction");
  });
});
