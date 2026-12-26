import assert from "node:assert/strict";
import { test } from "node:test";

import { monthStart, yearBefore } from "./days.ts";
import { filled } from "./snapshot-words.ts";

test("a month's start counts back over a year's end, and forward", () => {
  assert.equal(monthStart("2027-01-31", 11), "2026-02-01");
  assert.equal(monthStart("2027-03-31", 1), "2027-02-01");
  assert.equal(monthStart("2026-12-22", -1), "2027-01-01");
});

test("a year before a leap day is February 28", () => {
  assert.equal(yearBefore("2028-02-29"), "2027-02-28");
  assert.equal(yearBefore("2026-12-23"), "2025-12-23");
});

test("a template's words are filled in, and one its records don't give is refused", () => {
  assert.equal(filled("{{first}} to {{last}}", { first: "May", last: "June" }), "May to June");
  assert.throws(() => filled("{{never}}", { first: "May" }), /\{\{never\}\}/u);
});
