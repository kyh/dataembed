import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { RecordPage } from "./record-schema.ts";
import {
  countLabel,
  isKnownTimeZone,
  listRecordsInput,
  referenceIdOf,
  withTotal,
} from "./record-schema.ts";

describe("withTotal", () => {
  const page: RecordPage = {
    nextCursor: null,
    referenceLabels: {},
    records: [],
    total: { count: 1, kind: "at_least" },
  };

  test("moves the count, never below 0, and keeps how it was counted", () => {
    assert.deepEqual(withTotal(page, 2).total, { count: 3, kind: "at_least" });
    assert.deepEqual(withTotal(page, -5).total, { count: 0, kind: "at_least" });
  });

  test("leaves a page that has no total without one", () => {
    assert.equal(withTotal({ ...page, total: null }, 1).total, null);
  });
});

describe("isKnownTimeZone", () => {
  test("knows IANA zones and refuses the rest", () => {
    assert.equal(isKnownTimeZone("Europe/Berlin"), true);
    assert.equal(isKnownTimeZone("UTC"), true);
    assert.equal(isKnownTimeZone("Mars/Olympus_Mons"), false);
    assert.equal(isKnownTimeZone(""), false);
    assert.equal(isKnownTimeZone("Etc/GMT+5"), true);
  });

  test("refuses a UTC offset, which Postgres would read as a POSIX zone with its sign flipped", () => {
    assert.equal(isKnownTimeZone("+05:30"), false);
    assert.equal(isKnownTimeZone("-08:00"), false);
  });

  test("a list's time zone is checked by it", () => {
    assert.equal(
      listRecordsInput.safeParse({ object: "people", timeZone: "Asia/Tokyo" }).success,
      true,
    );
    assert.equal(
      listRecordsInput.safeParse({ object: "people", timeZone: "Nowhere" }).success,
      false,
    );
    assert.equal(
      listRecordsInput.safeParse({ object: "people", timeZone: "+05:30" }).success,
      false,
    );
  });
});

describe("referenceIdOf", () => {
  test("is the id a reference's labels are keyed by, and none for an empty value", () => {
    assert.equal(referenceIdOf("abc"), "abc");
    assert.equal(referenceIdOf(42), "42");
    assert.equal(referenceIdOf(["a", "1"]), '["a","1"]');
    assert.equal(referenceIdOf(""), null);
    assert.equal(referenceIdOf(null), null);
  });
});

describe("countLabel", () => {
  test("marks an estimate as about and a capped count as at least", () => {
    assert.equal(countLabel({ count: 1204, kind: "exact" }), "1,204");
    assert.equal(countLabel({ count: 1204, kind: "estimate" }), "~1,204");
    assert.equal(countLabel({ count: 10_000, kind: "at_least" }), "10,000+");
  });
});

const acceptsRange = (from: string, to: string) =>
  listRecordsInput.safeParse({ object: "deals", dateRange: { field: "closed", from, to } }).success;

test("date ranges include both ends and reject inverted or nonexistent days", () => {
  assert.ok(acceptsRange("2024-02-29", "2024-02-29"));
  assert.equal(acceptsRange("2025-02-29", "2025-03-01"), false);
  assert.equal(acceptsRange("2025-02-02", "2025-02-01"), false);
});
