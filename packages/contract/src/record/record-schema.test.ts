import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { RecordPage } from "./record-schema";
import { isKnownTimeZone, listRecordsInput, withTotal } from "./record-schema";

describe("withTotal", () => {
  const page: RecordPage = {
    nextCursor: null,
    referenceLabels: {},
    rows: [],
    total: { count: 1, exact: false },
  };

  test("moves the count, never below 0, and keeps how it was counted", () => {
    assert.deepEqual(withTotal(page, 2).total, { count: 3, exact: false });
    assert.deepEqual(withTotal(page, -5).total, { count: 0, exact: false });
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
  });
});
