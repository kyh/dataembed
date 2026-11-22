import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { z } from "zod";

import { attributeRef } from "@repo/contract/field/field-ref";
import { jsonObjectSchema } from "@repo/contract/value/value-schema";

import {
  itemProblems,
  itemsOfZodSchema,
  initialValuesOf,
  parseObjectSchema,
  submittableValues,
  zodOfJsonSchema,
} from "./json-schema";

describe("schema-driven form", () => {
  test("reads the shapes plugin inputs use", () => {
    const { items, unsupported } = itemsOfZodSchema(
      z.object({
        limit: z.number().int().min(1).max(100).optional(),
        mode: z.enum(["fast", "thorough"]).default("fast"),
        notes: z.string().max(2000).optional(),
        onlyEmpty: z.boolean().default(true),
        query: z.string().min(3).max(120),
        tags: z.array(z.string()).optional(),
      }),
    );

    assert.deepEqual(
      items.map((item) => [item.key, item.kind, item.required]),
      [
        ["limit", "number", false],
        ["mode", "enum", false],
        ["notes", "text", false],
        ["onlyEmpty", "boolean", false],
        ["query", "text", true],
      ],
    );
    assert.deepEqual(unsupported, ["tags"]);
    const notes = items.find((item) => item.key === "notes");
    const query = items.find((item) => item.key === "query");
    assert.equal(notes?.kind === "text" && notes.multiline, true);
    assert.equal(query?.kind === "text" && query.multiline, false);
    assert.deepEqual(initialValuesOf(items), {
      limit: null,
      mode: "fast",
      notes: "",
      onlyEmpty: true,
      query: "",
    });
    assert.deepEqual(initialValuesOf(items, { limit: 5, mode: "thorough", query: "acme" }), {
      limit: 5,
      mode: "thorough",
      notes: "",
      onlyEmpty: true,
      query: "acme",
    });
  });

  test("checks what would be submitted against the schema, naming each item by its label", () => {
    const schema = z.object({
      limit: z.number().int().min(1).max(10),
      query: z.string().min(3),
      site: z.url().optional(),
    });

    const { items } = itemsOfZodSchema(schema);

    const validator = zodOfJsonSchema(
      jsonObjectSchema.parse(z.toJSONSchema(schema, { io: "input" })),
    );

    const problems = (values: Record<string, string | number | null>) =>
      itemProblems(validator, items, { limit: 5, query: "abc", site: "", ...values });

    assert.deepEqual(problems({}), {});
    assert.deepEqual(problems({ limit: null, query: "" }), {
      limit: "Limit is required.",
      query: "Query is required.",
    });
    assert.deepEqual(problems({ query: "ab" }), { query: "Query needs at least 3 characters." });
    assert.deepEqual(problems({ limit: 0 }), { limit: "Limit must be at least 1." });
    assert.deepEqual(problems({ limit: 2.5 }), { limit: "Limit must be a whole number." });
    assert.deepEqual(Object.keys(problems({ site: "nope" })), ["site"]);
  });

  test("leaves a schema zod can't read to the server", () => {
    const { items } = itemsOfZodSchema(z.object({ query: z.string() }));
    const unreadable = zodOfJsonSchema({ not: {}, properties: { query: { type: "string" } } });
    assert.deepEqual(itemProblems(unreadable, items, { query: "" }), {});
  });

  test("drops blank values so the server applies its defaults", () => {
    const { items } = itemsOfZodSchema(
      z.object({ limit: z.number().optional(), query: z.string() }),
    );

    assert.deepEqual(submittableValues(items, { limit: null, query: "x" }), { query: "x" });
  });

  test("holds an option as its text, and submits the option", () => {
    const { items } = parseObjectSchema({ properties: { size: { default: 10, enum: [10, 25] } } });
    assert.deepEqual(initialValuesOf(items), { size: "10" });
    assert.deepEqual(submittableValues(items, { size: "25" }), { size: 25 });
  });

  test("shows a property's first example as its placeholder", () => {
    const { items } = itemsOfZodSchema(
      z.object({
        instructions: z.string().meta({ examples: ["Answer in French."] }),
        limit: z.number().meta({ examples: [25] }),
        plain: z.string(),
      }),
    );

    assert.deepEqual(
      items.map((item) => item.placeholder),
      ["Answer in French.", "25", null],
    );
  });

  test("reads options that name attributes, one or a list", () => {
    const { items, unsupported } = itemsOfZodSchema(
      z.object({
        groupBy: attributeRef({ types: ["select", "status"] }),
        shown: z.array(attributeRef()).default([]),
      }),
    );

    assert.deepEqual(unsupported, []);
    assert.deepEqual(
      items.map((item) =>
        item.kind === "attribute" ? [item.key, item.many, item.types, item.required] : null,
      ),
      [
        ["groupBy", false, ["select", "status"], true],
        ["shown", true, [], false],
      ],
    );
    assert.deepEqual(initialValuesOf(items), { groupBy: null, shown: [] });
  });

  test("a cleared value resets (null) or is left out, as `blank` says", () => {
    const { items } = itemsOfZodSchema(
      z.object({ limit: z.number().default(4), title: z.string().default("") }),
    );

    const values = { limit: null, title: "Leads" };
    assert.deepEqual(submittableValues(items, values), { title: "Leads" });
    assert.deepEqual(submittableValues(items, values, "reset"), { limit: null, title: "Leads" });
  });

  test("labels a property by its title, else by its key, initialisms in capitals", () => {
    const { items } = itemsOfZodSchema(
      z.object({
        apiKey: z.string(),
        recordIds: z.string(),
        stage: z.string().meta({ title: "Pipeline stage" }),
      }),
    );

    assert.deepEqual(
      items.map((item) => item.label),
      ["API key", "Record IDs", "Pipeline stage"],
    );
  });

  test("treats a schema it can't read as having no items", () => {
    assert.deepEqual(parseObjectSchema({ properties: "nope" }), { items: [], unsupported: [] });
  });

  test("can't edit a property whose name a form would read as a path", () => {
    const { items, unsupported } = parseObjectSchema({
      properties: {
        "a.b": { type: "string" },
        "c[0]": { type: "string" },
        plain: { type: "string" },
      },
    });

    assert.deepEqual(
      items.map((item) => item.key),
      ["plain"],
    );
    assert.deepEqual(unsupported, ["a.b", "c[0]"]);
  });
});
