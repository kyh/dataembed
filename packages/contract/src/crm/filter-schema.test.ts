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
import { viewConfigPatchSchema } from "../view/view-schema";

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
  it("takes every relative date the compiler reads", () => {
    for (const value of ["-7 days", "+7 days", "1 day", "2 weeks"]) {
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

  it("refuses a condition missing its value, naming the field, the operator and what it needs", () => {
    const refused: [
      { attributeId: string; operator: string; value?: string | string[] },
      string,
    ][] = [
      [{ attributeId: "stage", operator: "eq" }, "stage eq needs a value"],
      [{ attributeId: "name", operator: "iLike", value: "" }, "name iLike needs a value"],
      [{ attributeId: "stage", operator: "inArray" }, "stage inArray needs a value"],
      [{ attributeId: "stage", operator: "inArray", value: [] }, "stage inArray needs a value"],
      [
        { attributeId: "stage", operator: "notInArray", value: ["", ""] },
        "stage notInArray needs a value",
      ],
      [
        { attributeId: "amount", operator: "isBetween" },
        "amount isBetween needs a from or to value",
      ],
      [
        { attributeId: "amount", operator: "isBetween", value: ["", " "] },
        "amount isBetween needs a from or to value",
      ],
      [
        { attributeId: "due", operator: "isRelativeToToday" },
        'due isRelativeToToday needs a relative date such as "-7 days"',
      ],
    ];

    for (const [condition, message] of refused) {
      const parsed = filterConditionSchema.safeParse(condition);
      assert.ok(!parsed.success, JSON.stringify(condition));
      assert.deepEqual(
        parsed.error.issues.map((issue) => [issue.path, issue.message]),
        [[["value"], message]],
      );
    }
  });

  it("takes a condition with its value, and one whose operator takes none", () => {
    const taken = [
      { attributeId: "name", operator: "isEmpty" },
      { attributeId: "name", operator: "iLike", value: " " },
      { attributeId: "stage", operator: "inArray", value: ["won"] },
      { attributeId: "amount", operator: "isBetween", value: ["10", ""] },
      { attributeId: "amount", operator: "gt", value: 10 },
      { attributeId: "won", operator: "eq", value: false },
    ];

    for (const condition of taken) {
      assert.ok(filterConditionSchema.safeParse(condition).success, JSON.stringify(condition));
    }
  });

  it("refuses a value of the wrong shape for its operator", () => {
    const refused: [{ operator: string; value: string | string[] }, string][] = [
      [{ operator: "inArray", value: "won" }, "inArray takes a non-empty list"],
      [{ operator: "isBetween", value: "10" }, "isBetween takes [from, to]"],
      [{ operator: "isBetween", value: ["1", "2", "3"] }, "isBetween takes [from, to]"],
      [{ operator: "eq", value: ["won"] }, "eq takes a single value"],
    ];

    for (const [condition, message] of refused) {
      const parsed = filterConditionSchema.safeParse({ attributeId: "stage", ...condition });
      assert.equal(parsed.error?.issues[0]?.message, message, JSON.stringify(condition));
    }
  });

  it("takes a path into a json field and a reference's related field, beside what it took", () => {
    const stored = [
      { attributeId: "f1", operator: "eq", value: "x" },
      { attributeId: "f1", operator: "inArray", value: ["a", "b"] },
      { attributeId: "f1", operator: "isEmpty", value: "" },
    ];

    for (const condition of stored) {
      assert.deepEqual(filterConditionSchema.parse(condition), condition);
    }

    assert.deepEqual(
      filterConditionSchema.parse({
        attributeId: "address",
        operator: "eq",
        path: ["city"],
        value: "Berlin",
      }),
      { attributeId: "address", operator: "eq", path: ["city"], value: "Berlin" },
    );
    assert.deepEqual(
      filterConditionSchema.parse({
        attributeId: "company",
        operator: "isNotEmpty",
        related: "industry",
      }),
      { attributeId: "company", operator: "isNotEmpty", related: "industry", value: "" },
    );
  });

  it("refuses a path with no key, as a condition missing its value", () => {
    for (const path of [[], [""]]) {
      const parsed = filterConditionSchema.safeParse({
        attributeId: "address",
        operator: "isNotEmpty",
        path,
      });

      assert.equal(
        parsed.error?.issues[0]?.message,
        "address isNotEmpty needs a path such as address.city",
      );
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

  it("drops exactly the conditions the schema refuses for a missing value", () => {
    const drafts: FilterCondition[] = [
      { attributeId: "name", operator: "isEmpty", value: "" },
      { attributeId: "name", operator: "iLike", value: "" },
      { attributeId: "name", operator: "iLike", value: " " },
      { attributeId: "stage", operator: "inArray", value: [] },
      { attributeId: "stage", operator: "inArray", value: ["", ""] },
      { attributeId: "stage", operator: "inArray", value: ["won", ""] },
      { attributeId: "amount", operator: "isBetween", value: ["", ""] },
      { attributeId: "amount", operator: "isBetween", value: ["", "20"] },
      { attributeId: "due", operator: "isRelativeToToday", value: "" },
      { attributeId: "due", operator: "isRelativeToToday", value: "12345 days" },
      { attributeId: "due", operator: "isRelativeToToday", value: "-7 days" },
    ];

    for (const condition of drafts) {
      assert.equal(
        filterConditionSchema.safeParse(condition).success,
        conditionStatus(condition).kind === "active",
        JSON.stringify(condition),
      );
    }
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
