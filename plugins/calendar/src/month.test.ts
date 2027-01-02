import assert from "node:assert/strict";
import { test } from "node:test";

import { monthOf } from "./month.ts";

test("February includes leap day and aligns the first cell to Monday", () => {
  const february = monthOf("2024-02-29", 0);
  assert.equal(february.offset, 3);
  assert.equal(february.days.length, 29);
  assert.equal(february.first, "2024-02-01");
  assert.equal(february.last, "2024-02-29");
  assert.equal(monthOf("2024-01-31", 1).last, february.last);
  assert.equal(monthOf("2024-01-01", -1).first, "2023-12-01");
});
