import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { ConditionNeed, FilterCondition, FilterGroup } from "./filter-schema";
import {
  MAX_FILTER_CONDITIONS,
  MAX_SORTS,
  activeFilterGroup,
  conditionStatus,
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

type Condition = Pick<FilterCondition, "operator" | "value">;

describe("conditionStatus", () => {
  it("calls a condition with something to compare active, a malformed one too", () => {
    const active: Condition[] = [
      { operator: "isEmpty", value: "" },
      { operator: "iLike", value: " " },
      { operator: "iLike", value: "acme" },
      { operator: "inArray", value: ["a", ""] },
      { operator: "inArray", value: [" "] },
      { operator: "isBetween", value: ["10", ""] },
      { operator: "isBetween", value: ["", "20"] },
      { operator: "isBetween", value: ["1", "9"] },
      { operator: "isRelativeToToday", value: "-7 days" },
      { operator: "isRelativeToToday", value: "+1 month" },
      { operator: "eq", value: "abc" },
    ];
    for (const condition of active) {
      assert.deepEqual(conditionStatus(condition), { kind: "active" }, JSON.stringify(condition));
    }
  });

  it("says what an incomplete one still needs", () => {
    const incomplete: [Condition, ConditionNeed][] = [
      [{ operator: "iLike", value: "" }, "value"],
      [{ operator: "inArray", value: [] }, "value"],
      [{ operator: "inArray", value: ["", ""] }, "value"],
      [{ operator: "isBetween", value: ["", ""] }, "range"],
      [{ operator: "isBetween", value: [" ", ""] }, "range"],
      [{ operator: "isRelativeToToday", value: "" }, "relativeDate"],
      [{ operator: "isRelativeToToday", value: "  " }, "relativeDate"],
      [{ operator: "isRelativeToToday", value: "12345 days" }, "relativeDate"],
    ];
    for (const [condition, needs] of incomplete) {
      assert.deepEqual(
        conditionStatus(condition),
        { kind: "incomplete", needs },
        JSON.stringify(condition),
      );
    }
  });
});

describe("activeFilterGroup", () => {
  const draft: FilterGroup = {
    conditions: [
      { attributeId: "stage", operator: "inArray", value: [] },
      { attributeId: "name", operator: "iLike", value: "acme" },
      { attributeId: "name", operator: "iLike", value: "" },
      { attributeId: "amount", operator: "isBetween", value: ["10", ""] },
    ],
    join: "or",
  };

  it("keeps the active conditions in order, and the join", () => {
    assert.deepEqual(activeFilterGroup(draft), {
      conditions: [
        { attributeId: "name", operator: "iLike", value: "acme" },
        { attributeId: "amount", operator: "isBetween", value: ["10", ""] },
      ],
      join: "or",
    });
    assert.deepEqual(activeFilterGroup(activeFilterGroup(draft)), activeFilterGroup(draft));
  });

  it("leaves a group the schema takes, though the draft wasn't one", () => {
    assert.ok(!filterGroupSchema.safeParse(draft).success);
    assert.ok(filterGroupSchema.safeParse(activeFilterGroup(draft)).success);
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
