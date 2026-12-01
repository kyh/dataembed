import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { isCalendarDate } from "@repo/contract/value/value-schema";
import { isEmailText, isIsoTimestamp, valueText } from "@repo/contract/value/value-text";

import type { SeedContext, SeedField } from "./seed-values.ts";
import { seedValueFor } from "./seed-values.ts";

const field = (overrides: Partial<SeedField>) =>
  ({
    config: {},
    id: "f",
    isKey: false,
    slug: "value",
    sourceType: "text",
    type: "text",
    ...overrides,
  }) satisfies SeedField;

const context: SeedContext = {
  nextKey: new Map([["key", 41]]),
  nonce: "abc",
  referenceIds: new Map([["ref", ["1", "2"]]]),
};

const values = (seeded: SeedField, count = 50) =>
  Array.from({ length: count }, (_, index) => seedValueFor(seeded, context, index));

describe("a seed's values", () => {
  test("fit the field's type and the column's limits", () => {
    assert.ok(
      values(field({ slug: "email", type: "email" })).every((value) =>
        isEmailText(valueText(value)),
      ),
    );
    assert.ok(values(field({ type: "date" })).every((value) => isCalendarDate(valueText(value))));
    assert.ok(
      values(field({ type: "timestamp" })).every((value) => isIsoTimestamp(valueText(value))),
    );
    assert.ok(
      values(field({ sourceType: "character varying(4)" })).every(
        (value) => valueText(value).length <= 4,
      ),
    );

    const amounts = values(field({ sourceType: "numeric(4,2)", type: "currency" }));
    assert.ok(amounts.every((value) => Number(value) <= 99));

    const counts = values(field({ sourceType: "integer", type: "number" }));
    assert.ok(counts.every((value) => Number.isInteger(value)));

    const ratings = values(field({ config: { max: 3 }, type: "rating" }));
    assert.ok(ratings.every((value) => Number(value) >= 1 && Number(value) <= 3));
  });

  test("pick a select's options and a reference's records, or nothing when there are none", () => {
    const options = { options: [{ color: "gray" as const, label: "A", value: "a" }] };
    assert.ok(values(field({ config: options, type: "select" })).every((value) => value === "a"));
    assert.ok(
      values(field({ config: options, type: "multi_select" })).every(
        (value) => Array.isArray(value) && value.every((item) => item === "a"),
      ),
    );
    assert.equal(seedValueFor(field({ type: "select" }), context, 0), null);
    assert.ok(
      values(field({ id: "ref", type: "record_reference" })).every(
        (value) => value === "1" || value === "2",
      ),
    );
    assert.equal(seedValueFor(field({ id: "none", type: "record_reference" }), context, 0), null);
  });

  test("a key counts on from the next free number, or is unique text", () => {
    assert.deepEqual(
      [0, 1, 2].map((index) =>
        seedValueFor(field({ id: "key", isKey: true, type: "number" }), context, index),
      ),
      [41, 42, 43],
    );
    const texts = values(field({ isKey: true }));
    assert.equal(new Set(texts).size, texts.length);
  });
});
