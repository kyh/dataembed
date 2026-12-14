import assert from "node:assert/strict";
import { test } from "node:test";

import { dayOf, monthOf } from "./month.ts";

test("February includes leap day and aligns the first cell to Monday", () => {
  const february = monthOf("2024-02-29", 0);
  assert.equal(february.offset, 3);
  assert.equal(february.days.length, 29);
  assert.equal(february.first, "2024-02-01");
  assert.equal(february.last, "2024-02-29");
  assert.equal(monthOf("2024-01-31", 1).last, february.last);
  assert.equal(monthOf("2024-01-01", -1).first, "2023-12-01");
});

test("dates stay on their calendar day and instants use the viewer's time zone", () => {
  const zone = "America/Los_Angeles";
  assert.equal(dayOf("2024-04-01", zone), "2024-04-01");
  assert.equal(dayOf("2024-04-01T06:59:59Z", zone), "2024-03-31");
  assert.equal(dayOf("2024-04-01T07:00:00Z", zone), "2024-04-01");
  assert.equal(dayOf(null, zone), null);
  assert.equal(dayOf("invalid", zone), null);
});
