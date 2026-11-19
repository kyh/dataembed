import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { z } from "zod";

import { attributeRef } from "@repo/contract/crm/attribute-ref";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";

import {
  fieldProblems,
  fieldsOfZodSchema,
  initialValuesOf,
  parseObjectSchema,
  submittableValues,
  zodOfJsonSchema,
} from "./json-schema";

describe("schema-driven form", () => {
  test("reads the shapes plugin inputs use", () => {
    const { fields, unsupported } = fieldsOfZodSchema(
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
      fields.map((field) => [field.key, field.kind, field.required]),
      [
        ["limit", "number", false],
        ["mode", "enum", false],
        ["notes", "text", false],
        ["onlyEmpty", "boolean", false],
        ["query", "text", true],
      ],
    );
    assert.deepEqual(unsupported, ["tags"]);
    const notes = fields.find((field) => field.key === "notes");
    const query = fields.find((field) => field.key === "query");
    assert.equal(notes?.kind === "text" && notes.multiline, true);
    assert.equal(query?.kind === "text" && query.multiline, false);
    assert.deepEqual(initialValuesOf(fields), {
      limit: null,
      mode: "fast",
      notes: "",
      onlyEmpty: true,
      query: "",
    });
    assert.deepEqual(initialValuesOf(fields, { limit: 5, mode: "thorough", query: "acme" }), {
      limit: 5,
      mode: "thorough",
      notes: "",
      onlyEmpty: true,
      query: "acme",
    });
  });

  test("checks what would be submitted against the schema, in the field's words", () => {
    const schema = z.object({
      limit: z.number().int().min(1).max(10),
      query: z.string().min(3),
      site: z.url().optional(),
    });

    const { fields } = fieldsOfZodSchema(schema);

    const validator = zodOfJsonSchema(
      jsonObjectSchema.parse(z.toJSONSchema(schema, { io: "input" })),
    );

    const problems = (values: Record<string, string | number | null>) =>
      fieldProblems(validator, fields, { limit: 5, query: "abc", site: "", ...values });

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
    const { fields } = fieldsOfZodSchema(z.object({ query: z.string() }));
    const unreadable = zodOfJsonSchema({ not: {}, properties: { query: { type: "string" } } });
    assert.deepEqual(fieldProblems(unreadable, fields, { query: "" }), {});
  });

  test("drops blank values so the server applies its defaults", () => {
    const { fields } = fieldsOfZodSchema(
      z.object({ limit: z.number().optional(), query: z.string() }),
    );

    assert.deepEqual(submittableValues(fields, { limit: null, query: "x" }), { query: "x" });
  });

  test("holds an option as its text, and submits the option", () => {
    const { fields } = parseObjectSchema({ properties: { size: { default: 10, enum: [10, 25] } } });
    assert.deepEqual(initialValuesOf(fields), { size: "10" });
    assert.deepEqual(submittableValues(fields, { size: "25" }), { size: 25 });
  });

  test("shows a property's first example as its placeholder", () => {
    const { fields } = fieldsOfZodSchema(
      z.object({
        instructions: z.string().meta({ examples: ["Answer in French."] }),
        limit: z.number().meta({ examples: [25] }),
        plain: z.string(),
      }),
    );

    assert.deepEqual(
      fields.map((field) => field.placeholder),
      ["Answer in French.", "25", null],
    );
  });

  test("reads options that name attributes, one or a list", () => {
    const { fields, unsupported } = fieldsOfZodSchema(
      z.object({
        groupBy: attributeRef({ types: ["select", "status"] }),
        shown: z.array(attributeRef()).default([]),
      }),
    );

    assert.deepEqual(unsupported, []);
    assert.deepEqual(
      fields.map((field) =>
        field.kind === "attribute" ? [field.key, field.many, field.types, field.required] : null,
      ),
      [
        ["groupBy", false, ["select", "status"], true],
        ["shown", true, [], false],
      ],
    );
    assert.deepEqual(initialValuesOf(fields), { groupBy: null, shown: [] });
  });

  test("a cleared field resets (null) or is left out, as `blank` says", () => {
    const { fields } = fieldsOfZodSchema(
      z.object({ limit: z.number().default(4), title: z.string().default("") }),
    );

    const values = { limit: null, title: "Leads" };
    assert.deepEqual(submittableValues(fields, values), { title: "Leads" });
    assert.deepEqual(submittableValues(fields, values, "reset"), { limit: null, title: "Leads" });
  });

  test("labels a property by its title, else by its key, initialisms in capitals", () => {
    const { fields } = fieldsOfZodSchema(
      z.object({
        apiKey: z.string(),
        recordIds: z.string(),
        stage: z.string().meta({ title: "Pipeline stage" }),
      }),
    );

    assert.deepEqual(
      fields.map((field) => field.label),
      ["API key", "Record IDs", "Pipeline stage"],
    );
  });

  test("treats a schema it can't read as having no fields", () => {
    assert.deepEqual(parseObjectSchema({ properties: "nope" }), { fields: [], unsupported: [] });
  });

  test("can't edit a property whose name a form would read as a path", () => {
    const { fields, unsupported } = parseObjectSchema({
      properties: {
        "a.b": { type: "string" },
        "c[0]": { type: "string" },
        plain: { type: "string" },
      },
    });

    assert.deepEqual(
      fields.map((field) => field.key),
      ["plain"],
    );
    assert.deepEqual(unsupported, ["a.b", "c[0]"]);
  });
});
