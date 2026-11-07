import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { RecordPage } from "./record-schema";
import { isKnownTimeZone, listRecordsInput, recordHref, withTotal } from "./record-schema";

describe("recordHref", () => {
  test("is the record's page in its workspace, its id escaped", () => {
    assert.equal(recordHref("acme-k3x9q0", "people", "42"), "/acme-k3x9q0/objects/people/42");
    assert.equal(
      recordHref("acme-k3x9q0", "orders", '["a","b"]'),
      "/acme-k3x9q0/objects/orders/%5B%22a%22%2C%22b%22%5D",
    );
  });
});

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
