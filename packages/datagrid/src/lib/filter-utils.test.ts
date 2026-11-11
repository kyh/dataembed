import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { coerceFilterValue, getDefaultFilterCondition } from "./filter-utils";

const ATTRIBUTE_ID = "6f1e9a52-3c1d-4f0e-9b8a-2d7c5e4f3a21";

describe("filter conditions", () => {
  it("starts a condition with the variant's default operator", () => {
    assert.deepEqual(
      getDefaultFilterCondition({ id: ATTRIBUTE_ID, label: "Name", variant: "text" }),
      {
        attributeId: ATTRIBUTE_ID,
        operator: "iLike",
        value: "",
      },
    );
    assert.deepEqual(
      getDefaultFilterCondition({ id: ATTRIBUTE_ID, label: "Tags", variant: "multiSelect" }),
      { attributeId: ATTRIBUTE_ID, operator: "inArray", value: [] },
    );
    assert.deepEqual(
      getDefaultFilterCondition({ id: ATTRIBUTE_ID, label: "Notes", variant: "none" }),
      { attributeId: ATTRIBUTE_ID, operator: "isEmpty", value: "" },
    );
  });

  it("reshapes values when the operator changes", () => {
    assert.deepEqual(coerceFilterValue("inArray", "a"), ["a"]);
    assert.equal(coerceFilterValue("eq", ["a", "b"]), "a");
    assert.deepEqual(coerceFilterValue("isBetween", "5"), ["5", ""]);
    assert.equal(coerceFilterValue("isEmpty", "a"), "");
    assert.equal(coerceFilterValue("isRelativeToToday", "2024-01-01"), "");
    assert.equal(coerceFilterValue("eq", "-7 days"), "");
  });
});
