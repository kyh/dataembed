import assert from "node:assert/strict";
import { test } from "node:test";

import { errorLocation } from "./error-location";

test("an error's position is its line and the column under it", () => {
  const sql = "select id,\n  nme\nfrom deals";
  assert.deepEqual(errorLocation(sql, 14), { column: 2, line: 2, offset: 13, text: "  nme" });
  assert.deepEqual(errorLocation(sql, 1), {
    column: 0,
    line: 1,
    offset: 0,
    text: "select id,",
  });
  assert.equal(errorLocation(sql, 21)?.text, "from deals");
});

test("Postgres counts characters, not UTF-16 units", () => {
  const sql = "select '🙂', x";
  const location = errorLocation(sql, 13);
  assert.equal(location?.column, 12);
  assert.equal(location?.offset, 13);
  assert.equal(sql.slice(location?.offset), "x");
});

test("a position outside the query has no location", () => {
  assert.equal(errorLocation("select", 0), null);
  assert.equal(errorLocation("select", 7), null);
});
