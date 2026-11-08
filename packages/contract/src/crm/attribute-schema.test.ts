import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { attributeConfigSchema, attributeSchema, newOptionColor } from "./attribute-schema";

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
    const attribute = attributeSchema.parse({
      columnName: "country",
      config: { options },
      description: null,
      drift: "ok",
      filterVariant: "select",
      hasDefault: false,
      id: "a1",
      isArray: false,
      isHidden: false,
      isNullable: true,
      isPrimaryKey: false,
      isReadOnly: false,
      label: "Country",
      objectId: "o1",
      position: 0,
      slug: "country",
      sortable: true,
      sourceType: "country_code",
      type: "select",
      writable: { create: true, update: true },
    });
    assert.deepEqual(attribute.config.options, options);
  });
});
