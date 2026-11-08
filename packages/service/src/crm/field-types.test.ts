import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { BUNDLED_MANIFESTS } from "@repo/bundled-plugins/manifests";
import type { AttributeConfig } from "@repo/contract/crm/attribute-schema";
import { CORE_ATTRIBUTE_TYPES } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { PluginManifest } from "@repo/plugin-sdk/manifest";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import { definePluginServer } from "@repo/plugin-sdk/server";
import { z } from "zod";

import { createPluginRegistry, getPluginRegistry, registeredFieldType } from "../plugins/registry";
import { parseAttributeConfig, parseFieldValue } from "./field-types";
import { findUnstorableText, toStorableProvenance, toStorableText } from "./storable-text";

/** Core field types: registration, managed column types, config defaults and write validation. */

const fieldType = (type: string) => {
  const definition = registeredFieldType(type);
  assert.ok(definition, `${type} is registered`);
  return definition;
};

const parse = (type: string, value: JsonValue, config: AttributeConfig = {}, isNullable = true) =>
  parseFieldValue(fieldType(type), { config, id: "field", isNullable, label: "Field" }, value);

const rejects = (type: string, value: JsonValue, config: AttributeConfig = {}) =>
  assert.throws(() => parse(type, value, config), { code: "BAD_REQUEST" });

const options = (...values: string[]): AttributeConfig => ({
  options: values.map((value) => ({ color: "gray", label: value, value })),
});

/** The BAD_REQUEST message a value gets, or null when it is accepted. */
const message = (type: string, value: JsonValue, config: AttributeConfig = {}) => {
  try {
    parseFieldValue(
      fieldType(type),
      { config, id: "stage", isNullable: true, label: "Stage" },
      value,
    );
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return null;
};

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
    const filterVariants = Object.fromEntries(
      CORE_ATTRIBUTE_TYPES.map((type) => [type, fieldType(type).filterVariant]),
    );
    assert.deepEqual(filterVariants, {
      checkbox: "boolean",
      currency: "number",
      date: "date",
      email: "text",
      json: "none",
      long_text: "text",
      multi_select: "multiSelect",
      number: "number",
      phone: "text",
      rating: "number",
      record_reference: "none",
      select: "select",
      text: "text",
      timestamp: "date",
      url: "text",
    });
    for (const type of CORE_ATTRIBUTE_TYPES) {
      assert.equal(fieldType(type).pluginId, "core-fields");
      assert.equal(fieldType(type).core, true);
    }
  });

  test("are exactly what the core-fields plugin declares, bare ids in its order", () => {
    const manifests: readonly PluginManifest[] = BUNDLED_MANIFESTS;
    const coreFields = manifests.find((manifest) => manifest.id === "core-fields");
    assert.deepEqual(
      coreFields?.contributes.fieldTypes?.map((declaration) => declaration.id),
      [...CORE_ATTRIBUTE_TYPES],
    );
    assert.deepEqual(
      [...getPluginRegistry().fieldTypes.values()]
        .filter((definition) => definition.core)
        .map((definition) => definition.type),
      [...CORE_ATTRIBUTE_TYPES],
    );
  });

  test("references need a column; json and references don't sort; json is import-only", () => {
    assert.deepEqual(
      CORE_ATTRIBUTE_TYPES.filter((type) => fieldType(type).columnOnly),
      ["record_reference"],
    );
    assert.deepEqual(
      CORE_ATTRIBUTE_TYPES.filter((type) => !fieldType(type).sortable),
      ["record_reference", "json"],
    );
    assert.deepEqual(
      CORE_ATTRIBUTE_TYPES.filter((type) => !fieldType(type).offered),
      ["json"],
    );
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

  test("keep a field's AI prompt, whatever its type", () => {
    const ai = { prompt: "Rate the fit." };
    assert.deepEqual(parseAttributeConfig(fieldType("rating"), { ai }), { ai, max: 5 });
    assert.deepEqual(parseAttributeConfig(fieldType("text"), { ai, max: 3 }), { ai });
  });

  test("a plugin type's config is its declared schema's, refused in the type's words", () => {
    const noPrompt = "Write a prompt.";
    const manifest = definePluginManifest({
      category: "data",
      contributes: {
        fieldTypes: [
          {
            config: z.object({
              prompt: z.string({ error: noPrompt }).min(1, noPrompt),
              tone: z.string().default("plain"),
            }),
            description: "A drafted note.",
            filterVariant: "text",
            icon: "box",
            id: "draft",
            label: "Draft",
            storage: "overlay",
          },
        ],
      },
      description: "A test plugin.",
      icon: "box",
      id: "zz-draft",
      name: "zz-draft",
      tier: "default",
    });
    const draft = createPluginRegistry([manifest], {
      "zz-draft": definePluginServer(manifest, (api) => api.fieldTypes.bind("draft", {})),
    }).fieldTypes.get("zz-draft/draft");
    assert.ok(draft);
    assert.throws(() => parseAttributeConfig(draft, { plugin: {} }), {
      code: "BAD_REQUEST",
      message: "Draft settings: Write a prompt.",
    });
    assert.deepEqual(parseAttributeConfig(draft, { currency: "EUR", plugin: { prompt: "Hi" } }), {
      plugin: { prompt: "Hi", tone: "plain" },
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

  test("errors list the accepted values and the expected number format", () => {
    const stages: AttributeConfig = {
      options: [
        { color: "gray", label: "Lead", value: "lead" },
        { color: "blue", label: "Qualified", value: "qualified" },
        { color: "green", label: "won", value: "won" },
      ],
    };
    const expected = "Stage: Pick one of: lead (Lead), qualified (Qualified), won";
    assert.equal(message("select", "Won", stages), expected);
    assert.equal(message("select", 3, stages), expected);
    assert.equal(
      message("multi_select", ["lead", "Lost"], stages),
      "Stage: Pick any of: lead (Lead), qualified (Qualified), won",
    );
    const many: AttributeConfig = {
      options: Array.from({ length: 12 }, (_, index) => ({
        color: "gray" as const,
        label: `Step ${index}`,
        value: `s${index}`,
      })),
    };
    assert.match(message("select", "nope", many) ?? "", /s9 \(Step 9\), and 2 more$/u);
    assert.equal(message("number", "12 apples"), "Stage: enter a number like 12000 or 0.5");
    assert.equal(message("number", true), "Stage: enter a number like 12000 or 0.5");
    assert.equal(
      message("currency", "$12"),
      "Stage: enter an amount like 12000 or 99.95, without a currency sign",
    );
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
    assert.equal(parse("checkbox", "false"), false);
    rejects("checkbox", "yes");
    rejects("checkbox", "TRUE");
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

  test("no type stores a NUL character, in a string or a json key", () => {
    const nul = "Stage: text can't contain a NUL character.";
    assert.equal(message("text", "a\u0000b"), nul);
    assert.equal(message("multi_select", ["ok", "x\u0000"]), nul);
    assert.equal(message("json", { nested: [{ "k\u0000": 1 }] }), nul);
    assert.equal(message("json", { nested: ["\u0000"] }), nul);
    assert.equal(message("json", { "back\\slash": "\\u0000 is fine as text" }), null);
  });

  test("no type stores text that isn't well-formed UTF-16 (a lone surrogate), which jsonb refuses", () => {
    const invalid = "Stage: text contains an invalid character.";
    assert.equal(message("text", "x\uD800y"), invalid);
    assert.equal(message("long_text", "trailing \uDC00"), invalid);
    assert.equal(message("multi_select", ["ok", "\uD800"]), invalid);
    assert.equal(message("json", { nested: ["x\uD800y"] }), invalid);
    assert.equal(message("json", { nested: [{ "k\uD800": 1 }] }), invalid);
    // A well-formed pair is one character, not a lone half.
    assert.equal(message("text", "emoji \uD83D\uDE00 ok"), null);
    assert.equal(message("json", { "\uD83D\uDE00": "\uD83D\uDE00" }), null);
  });
});

describe("storable text", () => {
  test("finds the first problem anywhere in a value", () => {
    assert.equal(findUnstorableText("plain"), null);
    assert.equal(findUnstorableText(["a", { b: "\u0000" }]), "nul");
    assert.equal(findUnstorableText({ "\uDFFF": "key" }), "malformed");
    assert.equal(findUnstorableText([1, true, null, { a: [2] }]), null);
  });

  test("cleans plugin-reported text instead of refusing it", () => {
    assert.equal(toStorableText("a\u0000b\uD800c\uD83D\uDE00"), "ab\uFFFDc\uD83D\uDE00");
    assert.deepEqual(
      toStorableProvenance({
        evidence: "e\uD800",
        model: "m",
        sources: [{ title: "t\u0000", url: "https://x.io/\uDC00" }],
      }),
      {
        actor: undefined,
        evidence: "e\uFFFD",
        model: "m",
        reasoning: undefined,
        sources: [{ title: "t", url: "https://x.io/\uFFFD" }],
      },
    );
  });
});
