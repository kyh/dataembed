import assert from "node:assert/strict";
import { test } from "node:test";

import { dayOf } from "./value-day.ts";

test("dates stay on their calendar day and instants use the viewer's time zone", () => {
  const zone = "America/Los_Angeles";
  assert.equal(dayOf("2024-04-01", zone), "2024-04-01");
  assert.equal(dayOf("2024-04-01T06:59:59Z", zone), "2024-03-31");
  assert.equal(dayOf("2024-04-01T07:00:00Z", zone), "2024-04-01");
  assert.equal(dayOf(null, zone), null);
  assert.equal(dayOf("invalid", zone), null);
});
