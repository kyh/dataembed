import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { SqlHistoryEntry } from "./use-sql-history.ts";
import { MAX_SQL_HISTORY, withRan } from "./use-sql-history.ts";

const entry = (sql: string, dataSource = "sales") =>
  ({ dataSource, ranAt: "2026-11-22T10:00:00.000Z", sql }) satisfies SqlHistoryEntry;

describe("the console's history", () => {
  test("puts the newest first, and moves a statement run again to the top", () => {
    const history = withRan(withRan([entry("select 1")], entry("select 2")), entry("select 1"));
    assert.deepEqual(
      history.map(({ sql }) => sql),
      ["select 1", "select 2"],
    );
  });

  test("keeps the same text run on another source apart", () => {
    assert.equal(withRan([entry("select 1")], entry("select 1", "ops")).length, 2);
  });

  test("keeps the last 50", () => {
    let history: SqlHistoryEntry[] = [];

    for (let index = 0; index < MAX_SQL_HISTORY + 5; index += 1) {
      history = withRan(history, entry(`select ${index}`));
    }

    assert.equal(history.length, MAX_SQL_HISTORY);
    assert.equal(history[0]?.sql, `select ${MAX_SQL_HISTORY + 4}`);
  });
});
