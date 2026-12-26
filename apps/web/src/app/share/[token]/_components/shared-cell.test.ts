import assert from "node:assert/strict";
import { test } from "node:test";

import { sharedCellText } from "./shared-cell.ts";

const plain = { identifier: false, targetObjectId: null, type: "text" };

test("a shared cell reads the same for every visitor, and a reference shows its label only", () => {
  assert.equal(sharedCellText(plain, "Acme", {}), "Acme");
  assert.equal(sharedCellText(plain, null, {}), "");
  assert.equal(sharedCellText({ ...plain, type: "number" }, 1_234_567.5, {}), "1,234,567.5");
  assert.equal(
    sharedCellText({ ...plain, identifier: true, type: "number" }, 70_907_637, {}),
    "70907637",
  );
  assert.equal(sharedCellText({ ...plain, type: "currency" }, "12", {}), "12.00");
  assert.equal(sharedCellText({ ...plain, type: "date" }, "2026-03-01", {}), "3/1/2026");
  assert.equal(sharedCellText({ ...plain, type: "checkbox" }, false, {}), "No");
  assert.equal(sharedCellText({ ...plain, type: "json" }, { a: 1 }, {}), '{"a":1}');

  const reference = { ...plain, targetObjectId: "companies", type: "record_reference" };
  const labels = { companies: { "7": "Globex" } };
  assert.equal(sharedCellText(reference, "7", labels), "Globex");
  assert.equal(sharedCellText(reference, "8", labels), "", "an id never shows in its place");
});
