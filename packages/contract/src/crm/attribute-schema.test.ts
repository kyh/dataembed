import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  attributeConfigSchema,
  attributeDeleteProblem,
  attributeSchema,
  newOptionColor,
} from "./attribute-schema";
import { makeAttribute } from "./crm.fixture";

describe("newOptionColor", () => {
  test("new options take the most distinct colors first, then cycle", () => {
    assert.deepEqual(
      [0, 1, 2, 9, 10].map((index) => newOptionColor(index)),
      ["blue", "green", "amber", "gray", "blue"],
    );
  });
});

describe("attributeSchema", () => {
  test("returns an enum's options as a sync stored them, past what an input may give", () => {
    const options = Array.from({ length: 250 }, (_, index) => ({
      color: newOptionColor(index),
      label: index === 0 ? " " : `Country ${index}`,
      value: "x".repeat(index === 1 ? 300 : 2),
    }));

    assert.equal(attributeConfigSchema.safeParse({ options }).success, false);

    const attribute = attributeSchema.parse(
      makeAttribute({
        config: { options },
        filterVariant: "select",
        slug: "country",
        type: "select",
      }),
    );

    assert.deepEqual(attribute.config.options, options);
  });
});

describe("attributeDeleteProblem", () => {
  test("a field is deleted only once its column is gone, a key field never", () => {
    const cases = [
      { drift: "ok", expected: /still in its table.*isHidden/u, isPrimaryKey: false },
      { drift: "missing", expected: null, isPrimaryKey: false },
      { drift: "ok", expected: /key column/u, isPrimaryKey: true },
      { drift: "missing", expected: /key column/u, isPrimaryKey: true },
    ] as const;

    for (const { drift, expected, isPrimaryKey } of cases) {
      const problem = attributeDeleteProblem({ drift, isPrimaryKey, label: "Nickname" });

      if (expected === null) {
        assert.equal(problem, null);
      } else {
        assert.match(problem ?? "", expected, `${drift}, key: ${isPrimaryKey}`);
      }
    }
  });
});
