import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { FilterGroup } from "@repo/contract/crm/filter-schema";
import { filterGroupSchema } from "@repo/contract/crm/filter-schema";

import {
  coerceFilterValue,
  getActiveFilterGroup,
  getDefaultFilterCondition,
  getIsCompleteCondition,
} from "./filter-utils";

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

  it("knows when a condition is ready to send", () => {
    const base = { attributeId: ATTRIBUTE_ID };
    assert.ok(getIsCompleteCondition({ ...base, operator: "isEmpty", value: "" }));
    assert.ok(!getIsCompleteCondition({ ...base, operator: "iLike", value: "" }));
    assert.ok(getIsCompleteCondition({ ...base, operator: "iLike", value: "acme" }));
    assert.ok(!getIsCompleteCondition({ ...base, operator: "inArray", value: [] }));
    assert.ok(!getIsCompleteCondition({ ...base, operator: "isBetween", value: ["1", ""] }));
    assert.ok(getIsCompleteCondition({ ...base, operator: "isBetween", value: ["1", "9"] }));
    assert.ok(getIsCompleteCondition({ ...base, operator: "isRelativeToToday", value: "-7 days" }));
    assert.ok(!getIsCompleteCondition({ ...base, operator: "isRelativeToToday", value: "7" }));
    // The contract's grammar: what the server takes is complete, and only that.
    for (const value of ["+1 month", "1 week"]) {
      assert.ok(getIsCompleteCondition({ ...base, operator: "isRelativeToToday", value }), value);
    }
    assert.ok(
      !getIsCompleteCondition({ ...base, operator: "isRelativeToToday", value: "12345 days" }),
    );
  });

  it("drops incomplete conditions from the group it sends", () => {
    const group: FilterGroup = {
      conditions: [
        { attributeId: ATTRIBUTE_ID, operator: "iLike", value: "acme" },
        { attributeId: ATTRIBUTE_ID, operator: "eq", value: "" },
      ],
      join: "or",
    };
    const active = getActiveFilterGroup(group);
    assert.equal(active.conditions.length, 1);
    assert.equal(active.join, "or");
    assert.ok(filterGroupSchema.safeParse(active).success);
  });
});
