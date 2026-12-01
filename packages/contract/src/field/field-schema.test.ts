import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  fieldConfigSchema,
  fieldDeleteProblem,
  fieldSchema,
  newOptionColor,
} from "./field-schema.ts";
import { makeField } from "./field.fixture.ts";

describe("newOptionColor", () => {
  test("new options take the most distinct colors first, then cycle", () => {
    assert.deepEqual(
      [0, 1, 2, 9, 10].map((index) => newOptionColor(index)),
      ["blue", "green", "amber", "gray", "blue"],
    );
  });
});

describe("fieldSchema", () => {
  test("returns an enum's options as a sync stored them, past what an input may give", () => {
    const options = Array.from({ length: 250 }, (_, index) => ({
      color: newOptionColor(index),
      label: index === 0 ? " " : `Country ${index}`,
      value: "x".repeat(index === 1 ? 300 : 2),
    }));

    assert.equal(fieldConfigSchema.safeParse({ options }).success, false);

    const field = fieldSchema.parse(
      makeField({
        config: { options },
        filterVariant: "select",
        slug: "country",
        type: "select",
      }),
    );

    assert.deepEqual(field.config.options, options);
  });
});

describe("fieldDeleteProblem", () => {
  test("a field is deleted only once its column is gone, a key field never", () => {
    const cases = [
      { expected: /still in its table.*hidden/u, isPrimaryKey: false, missing: false },
      { expected: null, isPrimaryKey: false, missing: true },
      { expected: /key column/u, isPrimaryKey: true, missing: false },
      { expected: /key column/u, isPrimaryKey: true, missing: true },
    ] as const;

    for (const { expected, isPrimaryKey, missing } of cases) {
      const problem = fieldDeleteProblem({ isPrimaryKey, label: "Nickname", missing });

      if (expected === null) {
        assert.equal(problem, null);
      } else {
        assert.match(problem ?? "", expected, `missing: ${missing}, key: ${isPrimaryKey}`);
      }
    }
  });
});
