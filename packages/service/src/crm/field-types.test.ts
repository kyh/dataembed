import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { AttributeConfig } from "@repo/contract/crm/attribute-schema";
import { CORE_ATTRIBUTE_TYPES, CORE_FILTER_VARIANT } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";

import {
  getRegisteredFieldType,
  parseAttributeConfig,
  parseFieldValue,
  registerFieldType,
} from "./field-types";

/** Core field types: registration, managed column types, config defaults and write validation. */

const fieldType = (type: string) => {
  const definition = getRegisteredFieldType(type);
  assert.ok(definition, `${type} is registered`);
  return definition;
};

const parse = (type: string, value: JsonValue, config: AttributeConfig = {}, isNullable = true) =>
  parseFieldValue(fieldType(type), { config, isNullable, label: "Field" }, value);

const rejects = (type: string, value: JsonValue, config: AttributeConfig = {}) =>
  assert.throws(() => parse(type, value, config), { code: "BAD_REQUEST" });

const options = (...values: string[]): AttributeConfig => ({
  options: values.map((value) => ({ color: "gray", label: value, value })),
});

describe("core field types", () => {
  test("register every core type with its filter variant and managed column", () => {
    const managedColumns = Object.fromEntries(
      CORE_ATTRIBUTE_TYPES.map((type) => [type, fieldType(type).managedColumn]),
    );
    assert.deepEqual(managedColumns, {
      checkbox: "boolean",
      currency: "numeric",
      date: "date",
      email: "text",
      json: "jsonb",
      long_text: "text",
      multi_select: "text[]",
      number: "numeric",
      phone: "text",
      rating: "smallint",
      record_reference: "uuid",
      select: "text",
      text: "text",
      timestamp: "timestamptz",
      url: "text",
    });
    for (const type of CORE_ATTRIBUTE_TYPES) {
      assert.equal(fieldType(type).filterVariant, CORE_FILTER_VARIANT[type]);
      assert.equal(fieldType(type).pluginId, null);
    }
  });

  test("refuse a second registration of an id", () => {
    assert.throws(() => registerFieldType(fieldType("text")), /already registered/u);
  });

  test("apply config defaults and reject bad configs", () => {
    assert.deepEqual(parseAttributeConfig(fieldType("currency"), {}), { currency: "USD" });
    assert.deepEqual(parseAttributeConfig(fieldType("rating"), { currency: "EUR" }), { max: 5 });
    assert.deepEqual(parseAttributeConfig(fieldType("text"), { max: 3 }), {});
    assert.throws(() => parseAttributeConfig(fieldType("select"), options("a", "a")), {
      code: "BAD_REQUEST",
    });
    assert.throws(() => parseAttributeConfig(fieldType("record_reference"), {}), {
      code: "BAD_REQUEST",
    });
  });
});

describe("value validation", () => {
  test("select and multi-select values come from the options (any value when none)", () => {
    assert.equal(parse("select", "won", options("won", "lost")), "won");
    rejects("select", "maybe", options("won", "lost"));
    assert.equal(parse("select", "anything"), "anything");
    assert.deepEqual(parse("multi_select", ["a", "b", "a"], options("a", "b")), ["a", "b"]);
    rejects("multi_select", ["a", "c"], options("a", "b"));
  });

  test("numbers, ratings and checkboxes accept their text forms", () => {
    assert.equal(parse("number", "42"), 42);
    assert.equal(parse("currency", "12.50"), "12.50");
    assert.equal(parse("currency", "123456789012345678901"), "123456789012345678901");
    rejects("number", "12 apples");
    assert.equal(parse("rating", "4"), 4);
    rejects("rating", 6);
    assert.equal(parse("rating", 7, { max: 10 }), 7);
    rejects("rating", 1.5);
    assert.equal(parse("checkbox", "true"), true);
    rejects("checkbox", "yes");
  });

  test("emails, URLs, dates and timestamps are checked for shape", () => {
    assert.equal(parse("email", " ada@example.com "), "ada@example.com");
    rejects("email", "ada@");
    assert.equal(parse("url", "acme.com"), "acme.com");
    assert.equal(parse("url", "https://acme.com/pricing?x=1"), "https://acme.com/pricing?x=1");
    rejects("url", "not a url");
    assert.equal(parse("date", "2024-02-29"), "2024-02-29");
    rejects("date", "2025-02-30");
    assert.equal(parse("timestamp", "2025-01-31T09:30:00Z"), "2025-01-31T09:30:00Z");
    rejects("timestamp", "yesterday");
  });

  test("empty values clear non-text fields, and required fields refuse them", () => {
    assert.equal(parse("number", ""), null);
    assert.equal(parse("date", null), null);
    assert.equal(parse("text", ""), "");
    assert.throws(() => parse("text", null, {}, false), { code: "BAD_REQUEST" });
  });
});
