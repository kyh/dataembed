import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { FilterField } from "./filter-utils.ts";
import {
  coerceFilterValue,
  filterPathText,
  getConditionFieldKey,
  getDefaultFilterCondition,
  getFilterFieldKey,
  getFilterOperators,
  getOperatorLabel,
  getValueFilterCondition,
  relativeDateAmountText,
  relativeDateValueOf,
  withFilterPath,
} from "./filter-utils.ts";

const FIELD_ID = "6f1e9a52-3c1d-4f0e-9b8a-2d7c5e4f3a21";

describe("filter conditions", () => {
  it("starts a condition with the variant's default operator", () => {
    assert.deepEqual(getDefaultFilterCondition({ id: FIELD_ID, label: "Name", variant: "text" }), {
      field: FIELD_ID,
      operator: "iLike",
      value: "",
    });
    assert.deepEqual(
      getDefaultFilterCondition({ id: FIELD_ID, label: "Tags", variant: "multiSelect" }),
      { field: FIELD_ID, operator: "inArray", value: [] },
    );
    assert.deepEqual(getDefaultFilterCondition({ id: FIELD_ID, label: "Notes", variant: "none" }), {
      field: FIELD_ID,
      operator: "isEmpty",
      value: "",
    });
  });

  it("reshapes values when the operator changes", () => {
    assert.deepEqual(coerceFilterValue("inArray", "a"), ["a"]);
    assert.equal(coerceFilterValue("eq", ["a", "b"]), "a");
    assert.deepEqual(coerceFilterValue("isBetween", "5"), ["5", ""]);
    assert.equal(coerceFilterValue("isEmpty", "a"), "");
    assert.equal(coerceFilterValue("isRelativeToToday", "2024-01-01"), "");
    assert.equal(coerceFilterValue("eq", "-7 days"), "");
  });

  it("names a related field as the reference and the target's field", () => {
    const industry = {
      id: FIELD_ID,
      label: "Company › Industry",
      related: "industry-id",
      variant: "select",
    } as const;

    assert.deepEqual(getDefaultFilterCondition(industry), {
      field: FIELD_ID,
      operator: "inArray",
      related: "industry-id",
      value: [],
    });
    assert.equal(getFilterFieldKey(industry), `${FIELD_ID}>industry-id`);
    assert.equal(
      getConditionFieldKey(getDefaultFilterCondition(industry)),
      getFilterFieldKey(industry),
    );
  });
});

describe("a path into a json field", () => {
  const meta = { id: FIELD_ID, label: "Meta", takesPath: true, variant: "none" } as const;
  const whole = getDefaultFilterCondition(meta);

  it("reads keys from dotted text and takes text operators on them", () => {
    const city = withFilterPath(meta, { ...whole, operator: "isNotEmpty" }, "address.city");
    assert.deepEqual(city, {
      field: FIELD_ID,
      operator: "isNotEmpty",
      path: ["address", "city"],
      value: "",
    });
    assert.deepEqual(
      getFilterOperators(meta, city),
      getFilterOperators({ ...meta, variant: "text" }, {}),
    );
    assert.equal(getOperatorLabel("isNotEmpty", city), "exists");
    assert.equal(getOperatorLabel("isNotEmpty", {}), "is not empty");
  });

  it("cleared, is the field itself again, its operator one the field takes", () => {
    const typed = withFilterPath(
      meta,
      { ...whole, operator: "iLike", path: ["a"], value: "x" },
      "",
    );

    assert.deepEqual(typed, { field: FIELD_ID, operator: "isEmpty", value: "" });
    assert.deepEqual(withFilterPath(meta, whole, ".").path, []);
  });
});

describe("the text a filter input shows", () => {
  it("keeps a path typed mid-way while it still reads as the condition's path", () => {
    assert.equal(filterPathText(["address"], "address."), "address.");
    assert.equal(filterPathText(undefined, ""), "");
  });

  it("shows a path written elsewhere over a draft that no longer reads as it", () => {
    assert.equal(filterPathText(["address", "city"], "address"), "address.city");
    assert.equal(filterPathText(undefined, "address"), "");
  });

  it("keeps a relative amount typed while it sends the value", () => {
    assert.equal(relativeDateAmountText("12345 days", "12345", "days"), "12345");
    assert.equal(relativeDateAmountText("7 weeks", "7.5", "weeks"), "7.5");
    assert.equal(relativeDateAmountText("", "", "days"), "");
  });

  it("shows a relative amount written elsewhere over a stale draft", () => {
    assert.equal(relativeDateAmountText("30 days", "7", "days"), "30");
    assert.equal(relativeDateAmountText("", "7", "days"), "");
  });

  it("builds a relative value only from a number", () => {
    assert.equal(relativeDateValueOf("-7", "days"), "-7 days");
    assert.equal(relativeDateValueOf("2.9", "months"), "2 months");
    assert.equal(relativeDateValueOf(" ", "days"), "");
    assert.equal(relativeDateValueOf("x", "days"), "");
  });
});

const field = (variant: FilterField["variant"], extra: Partial<FilterField> = {}) => ({
  id: FIELD_ID,
  label: "Field",
  variant,
  ...extra,
});

describe("filter by a cell's value", () => {
  it("keeps or leaves out records holding it", () => {
    assert.deepEqual(getValueFilterCondition(field("text"), "Acme", false), {
      field: FIELD_ID,
      operator: "eq",
      value: "Acme",
    });
    assert.deepEqual(getValueFilterCondition(field("number"), 12.5, true), {
      field: FIELD_ID,
      operator: "ne",
      value: "12.5",
    });
    assert.deepEqual(getValueFilterCondition(field("boolean"), false, false)?.value, "false");
    assert.deepEqual(getValueFilterCondition(field("multiSelect"), ["a", "b"], true), {
      field: FIELD_ID,
      operator: "notInArray",
      value: ["a", "b"],
    });
  });

  it("filters an empty cell by emptiness", () => {
    for (const value of [null, undefined, "", []]) {
      assert.equal(getValueFilterCondition(field("text"), value, false)?.operator, "isEmpty");
      assert.equal(
        getValueFilterCondition(field("multiSelect"), value, true)?.operator,
        "isNotEmpty",
      );
    }
  });

  it("reads a date as a day, a timestamp as the viewer's day", () => {
    assert.equal(getValueFilterCondition(field("date"), "2024-03-09", false)?.value, "2024-03-09");
    const instant = new Date(2024, 2, 9, 23, 30);
    assert.equal(
      getValueFilterCondition(field("date"), instant.toISOString(), false)?.value,
      "2024-03-09",
    );
  });

  it("offers nothing a field's operators can't say", () => {
    assert.equal(getValueFilterCondition(field("none"), { k: 1 }, false), null);
    assert.equal(getValueFilterCondition(field("none"), "x", false), null);
    assert.equal(getValueFilterCondition(field("text"), "x".repeat(1001), false), null);
    assert.deepEqual(
      getValueFilterCondition(field("none", { operators: ["eq", "ne", "isEmpty"] }), 7, true),
      { field: FIELD_ID, operator: "ne", value: "7" },
    );
  });
});
