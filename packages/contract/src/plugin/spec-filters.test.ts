import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { dateRangeOf, filterRefValueOf, periodBoundsOf } from "./spec-filters.ts";
import type { SpecFilterValue } from "./spec-filters.ts";

const TODAY = "2026-03-15";

describe("periodBoundsOf", () => {
  test("the last days count today in, and the period before is as many days", () => {
    assert.deepEqual(periodBoundsOf("7d", TODAY), {
      current: { from: "2026-03-09", to: "2026-03-15" },
      previous: { from: "2026-03-02", to: "2026-03-08" },
    });
  });

  test("to date compares with the same days of the month, quarter or year before", () => {
    assert.deepEqual(periodBoundsOf("mtd", TODAY), {
      current: { from: "2026-03-01", to: "2026-03-15" },
      previous: { from: "2026-02-01", to: "2026-02-15" },
    });
    assert.deepEqual(periodBoundsOf("qtd", "2026-05-31"), {
      current: { from: "2026-04-01", to: "2026-05-31" },
      previous: { from: "2026-01-01", to: "2026-02-28" },
    });
    assert.deepEqual(periodBoundsOf("ytd", TODAY), {
      current: { from: "2026-01-01", to: "2026-03-15" },
      previous: { from: "2025-01-01", to: "2025-03-15" },
    });
  });

  test("months back end today; a custom range compares with as many days before it", () => {
    assert.deepEqual(periodBoundsOf("12m", TODAY)?.current, { from: "2025-03-16", to: TODAY });
    assert.deepEqual(periodBoundsOf("6m", "2026-03-31"), {
      current: { from: "2025-10-01", to: "2026-03-31" },
      previous: { from: "2025-04-01", to: "2025-09-30" },
    });
    assert.deepEqual(periodBoundsOf({ from: "2026-02-01", to: "2026-02-10" }, TODAY), {
      current: { from: "2026-02-01", to: "2026-02-10" },
      previous: { from: "2026-01-22", to: "2026-01-31" },
    });
  });

  test("all time has no bounds", () => {
    assert.equal(periodBoundsOf("all", TODAY), null);
  });
});

test("a custom range is two dates in order", () => {
  assert.deepEqual(dateRangeOf("2026-01-01", "2026-01-31"), {
    from: "2026-01-01",
    to: "2026-01-31",
  });
  assert.equal(dateRangeOf("2026-02-01", "2026-01-31"), null);
  assert.equal(dateRangeOf("soon", "2026-01-31"), null);
});

describe("filterRefValueOf", () => {
  const values = new Map<string, SpecFilterValue>([
    ["period", { compare: false, kind: "period", range: "30d" }],
    ["stage", { kind: "select", value: ["won"] }],
    ["owner", { kind: "select", value: null }],
    ["ever", { compare: true, kind: "period", range: "all" }],
  ]);

  test("a period's dates, a choice's value", () => {
    assert.deepEqual(filterRefValueOf({ $filter: "period", at: "end" }, values, TODAY), {
      kind: "value",
      value: TODAY,
    });
    assert.deepEqual(filterRefValueOf({ $filter: "stage" }, values, TODAY), {
      kind: "value",
      value: ["won"],
    });
  });

  test("nothing chosen and all time are unset; the period before is off while comparing is, and for all time", () => {
    assert.deepEqual(filterRefValueOf({ $filter: "owner" }, values, TODAY), { kind: "unset" });
    assert.deepEqual(filterRefValueOf({ $filter: "ever", at: "start" }, values, TODAY), {
      kind: "unset",
    });
    assert.deepEqual(filterRefValueOf({ $filter: "period", at: "previousStart" }, values, TODAY), {
      kind: "off",
    });
    assert.deepEqual(filterRefValueOf({ $filter: "ever", at: "previousEnd" }, values, TODAY), {
      kind: "off",
    });
    assert.deepEqual(filterRefValueOf({ $filter: "nope" }, values, TODAY), { kind: "missing" });
  });
});
