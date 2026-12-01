import assert from "node:assert/strict";
import { test } from "node:test";

import { errorLocation, locationAt } from "./error-location.ts";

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

test("end of input, one past the last character, is just past the last word", () => {
  assert.deepEqual(errorLocation("select", 7), { column: 6, line: 1, offset: 6, text: "select" });
  assert.deepEqual(errorLocation("select 1 +\n\n  ", 15), {
    column: 10,
    line: 1,
    offset: 10,
    text: "select 1 +",
  });
});

test("end of input on a later line is on that line", () => {
  assert.deepEqual(errorLocation("select name\nfrom companies where", 33), {
    column: 20,
    line: 2,
    offset: 32,
    text: "from companies where",
  });
});

test("an offset into a longer text names its line there, counting characters", () => {
  assert.deepEqual(locationAt("select 1;\n  select '🙂', nope", 23), {
    column: 12,
    line: 2,
    offset: 23,
    text: "  select '🙂', nope",
  });
});

test("a position outside the query has no location", () => {
  assert.equal(errorLocation("select", 0), null);
  assert.equal(errorLocation("select", 8), null);
});
