import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { isKnownTimeZone, listRecordsInput, recordHref } from "./record-schema";

describe("recordHref", () => {
  test("is the record's page in its workspace, its id escaped", () => {
    assert.equal(recordHref("acme-k3x9q0", "people", "42"), "/acme-k3x9q0/objects/people/42");
    assert.equal(
      recordHref("acme-k3x9q0", "orders", '["a","b"]'),
      "/acme-k3x9q0/objects/orders/%5B%22a%22%2C%22b%22%5D",
    );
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
