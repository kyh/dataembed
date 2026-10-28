import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  MAX_FILTER_CONDITIONS,
  MAX_SORTS,
  filterConditionSchema,
  filterGroupSchema,
  formatRelativeDate,
  isListOperator,
  isValuelessOperator,
  parseRelativeDate,
  sortListSchema,
} from "./filter-schema";
import { viewConfigPatchSchema } from "./view-schema";

const relative = (value: string) =>
  filterConditionSchema.safeParse({ attributeId: "due", operator: "isRelativeToToday", value });

describe("parseRelativeDate", () => {
  it("reads a signed count and a unit, singular or plural, as the compiler does", () => {
    assert.deepEqual(parseRelativeDate("-7 days"), { amount: -7, unit: "days" });
    assert.deepEqual(parseRelativeDate("+2 weeks"), { amount: 2, unit: "weeks" });
    assert.deepEqual(parseRelativeDate("1 month"), { amount: 1, unit: "months" });
    assert.deepEqual(parseRelativeDate(" 0  days "), { amount: 0, unit: "days" });
  });

  it("refuses anything else", () => {
    for (const text of ["", "7", "7days", "7 years", "12345 days", "-7 days ago", "a week"]) {
      assert.equal(parseRelativeDate(text), null, text);
    }
  });

  it("reads back what formatRelativeDate writes", () => {
    assert.equal(formatRelativeDate(-7, "days"), "-7 days");
    assert.equal(formatRelativeDate(2.9, "weeks"), "2 weeks");
    assert.deepEqual(parseRelativeDate(formatRelativeDate(-3, "months")), {
      amount: -3,
      unit: "months",
    });
  });
});

describe("filterConditionSchema", () => {
  it("takes every relative date the compiler reads, and an unfinished empty one", () => {
    for (const value of ["-7 days", "+7 days", "1 day", "2 weeks", ""]) {
      assert.ok(relative(value).success, value);
    }
  });

  it("refuses a relative date the compiler can't read", () => {
    for (const value of ["12345 days", "soon", "7"]) {
      const parsed = relative(value);
      assert.ok(!parsed.success, value);
      assert.deepEqual(parsed.error.issues[0]?.path, ["value"]);
    }
  });

  it("names the valueless and list operators", () => {
    assert.ok(isValuelessOperator("isEmpty") && isValuelessOperator("isNotEmpty"));
    assert.ok(!isValuelessOperator("eq"));
    assert.ok(isListOperator("inArray") && isListOperator("notInArray"));
    assert.ok(!isListOperator("isBetween"));
  });
});

describe("filter and sort limits", () => {
  const condition = { attributeId: "name", operator: "isEmpty" } as const;

  it("caps conditions and sorts, in a view's patch too", () => {
    const conditions = Array.from({ length: MAX_FILTER_CONDITIONS + 1 }, () => condition);
    assert.ok(!filterGroupSchema.safeParse({ conditions }).success);
    assert.ok(filterGroupSchema.safeParse({ conditions: conditions.slice(1) }).success);
    assert.ok(!viewConfigPatchSchema.safeParse({ filter: { conditions } }).success);
    const sorts = Array.from({ length: MAX_SORTS + 1 }, () => ({ attributeId: "name" }));
    assert.ok(!sortListSchema.safeParse(sorts).success);
    assert.ok(sortListSchema.safeParse(sorts.slice(1)).success);
  });

  it("keeps a patch's untouched filter parts out of it", () => {
    assert.deepEqual(viewConfigPatchSchema.parse({ filter: { join: "or" } }), {
      filter: { join: "or" },
    });
  });
});
