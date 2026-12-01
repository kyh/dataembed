import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { FieldConfig, FieldType } from "@repo/contract/field/field-schema";
import { CORE_FIELD_TYPES, fieldConfigSchema } from "@repo/contract/field/field-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";

import type { FieldTypeServerBinding } from "./values.ts";
import { SERVER_BINDINGS } from "./values.ts";

const bindingOf: (type: FieldType) => FieldTypeServerBinding = (type: FieldType) =>
  SERVER_BINDINGS[type];

const parse = (type: FieldType, value: JsonValue, config: FieldConfig = {}) => {
  const parsed = bindingOf(type).value(config).safeParse(value);

  return parsed.success ? { stored: parsed.data } : { refused: parsed.error.issues[0]?.message };
};

const stored = (type: FieldType, value: JsonValue, config: FieldConfig = {}) => {
  const result = parse(type, value, config);
  assert.ok("stored" in result, `${type} takes ${JSON.stringify(value)}: ${result.refused}`);

  return result.stored;
};

const refused = (type: FieldType, value: JsonValue, config: FieldConfig = {}) => {
  const result = parse(type, value, config);
  assert.ok("refused" in result, `${type} refuses ${JSON.stringify(value)}`);

  return result.refused;
};

const options: (...values: string[]) => FieldConfig = (...values: string[]) => ({
  options: values.map((value) => ({ color: "gray", label: value, value })),
});

describe("the core types", () => {
  test("keep a written blank as a value only for text", () => {
    assert.deepEqual(
      CORE_FIELD_TYPES.filter((type) => bindingOf(type).blankIsValue === true),
      ["text", "long_text"],
    );
  });
});

describe("values", () => {
  test("ratings are whole numbers up to the field's maximum (5 by default)", () => {
    assert.equal(stored("rating", "4"), 4);
    refused("rating", 6);
    assert.equal(stored("rating", 7, { max: 10 }), 7);
    assert.equal(refused("rating", 1.5), "Enter a whole number");
  });

  test("phones, URLs and dates are checked for shape", () => {
    assert.equal(stored("phone", "+1 (555) 010-2030 ext. 4"), "+1 (555) 010-2030 ext. 4");
    assert.equal(refused("url", "not a url"), "Enter a URL or domain like acme.com");
    assert.equal(refused("date", "2025-02-30"), "Use a date like 2025-01-31");
  });

  test("text has a length cap, JSON takes any JSON, a reference takes a record id", () => {
    refused("text", "x".repeat(10_001));
    assert.deepEqual(stored("json", { plan: "pro", seats: [1, 2] }), {
      plan: "pro",
      seats: [1, 2],
    });
    assert.equal(stored("record_reference", " 7f1c "), "7f1c");
    assert.equal(stored("record_reference", 42), 42);
    refused("record_reference", "");
  });
});

const normalize = (type: FieldType, config: FieldConfig) =>
  bindingOf(type).config?.safeParse(fieldConfigSchema.parse(config)) ?? null;

describe("config", () => {
  test("a currency drops parts it doesn't use", () => {
    assert.deepEqual(normalize("currency", { currency: "EUR", max: 3 })?.data, { currency: "EUR" });
  });

  test("keeps a select's options in order and refuses one value twice", () => {
    const { options: listed = [] } = options("b", "a");
    assert.deepEqual(normalize("select", { max: 4, options: listed })?.data, { options: listed });
    assert.equal(normalize("multi_select", options("a", "a"))?.success, false);
  });
});
