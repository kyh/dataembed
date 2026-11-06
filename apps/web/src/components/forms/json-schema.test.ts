import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { z } from "zod";

import { attributeRef } from "@repo/contract/crm/attribute-ref";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";

import {
  changedValues,
  fieldError,
  initialValuesOf,
  parseObjectSchema,
  submittableValues,
} from "./json-schema";

/** The JSON Schema a plugin's zod input, settings or options become on the wire. */
const schemaOf = (schema: z.ZodType): JsonObject =>
  jsonObjectSchema.parse(z.toJSONSchema(schema, { io: "input" }));

describe("schema-driven form", () => {
  test("reads the shapes plugin inputs use", () => {
    const schema = schemaOf(
      z.object({
        limit: z.number().int().min(1).max(100).optional(),
        mode: z.enum(["fast", "thorough"]).default("fast"),
        notes: z.string().max(2000).optional(),
        onlyEmpty: z.boolean().default(true),
        query: z.string().min(3).max(120),
        tags: z.array(z.string()).optional(),
      }),
    );
    const { fields, unsupported } = parseObjectSchema(schema);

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
    assert.deepEqual(initialValuesOf(fields), { mode: "fast", onlyEmpty: true });
    assert.deepEqual(initialValuesOf(fields, { mode: "thorough", query: "acme" }), {
      mode: "thorough",
      onlyEmpty: true,
      query: "acme",
    });
  });

  test("validates required, length and range", () => {
    const schema = schemaOf(
      z.object({ limit: z.number().int().min(1).max(10), query: z.string().min(3) }),
    );
    const { fields } = parseObjectSchema(schema);
    const [limit, query] = fields;
    assert.ok(limit && query);
    assert.equal(fieldError(query, ""), "Query is required.");
    assert.equal(fieldError(query, "ab"), "Query needs at least 3 characters.");
    assert.equal(fieldError(query, "abc"), null);
    assert.equal(fieldError(limit, 0), "Limit must be at least 1.");
    assert.equal(fieldError(limit, 2.5), "Limit must be a whole number.");
    assert.equal(fieldError(limit, 5), null);
  });

  test("drops blank values so the server applies its defaults", () => {
    const { fields } = parseObjectSchema(
      schemaOf(z.object({ limit: z.number().optional(), query: z.string() })),
    );
    assert.deepEqual(submittableValues(fields, { limit: null, query: "x" }), { query: "x" });
  });

  test("shows a property's first example as its placeholder", () => {
    const { fields } = parseObjectSchema(
      schemaOf(
        z.object({
          instructions: z.string().meta({ examples: ["Answer in French."] }),
          limit: z.number().meta({ examples: [25] }),
          plain: z.string(),
        }),
      ),
    );
    assert.deepEqual(
      fields.map((field) => field.placeholder),
      ["Answer in French.", "25", null],
    );
  });

  test("reads options that name attributes, one or a list", () => {
    const { fields, unsupported } = parseObjectSchema(
      schemaOf(
        z.object({
          groupBy: attributeRef({ types: ["select", "status"] }),
          shown: z.array(attributeRef()).default([]),
        }),
      ),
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
    const [groupBy, shown] = fields;
    assert.ok(groupBy && shown);
    assert.equal(fieldError(groupBy, null), "Group by is required.");
    assert.deepEqual(initialValuesOf(fields), { shown: [] });
  });

  test("a cleared field resets (null) or is left out, as `blank` says", () => {
    const { fields } = parseObjectSchema(
      schemaOf(z.object({ limit: z.number().default(4), title: z.string().default("") })),
    );
    const values = { limit: null, title: "Leads" };
    assert.deepEqual(submittableValues(fields, values), { title: "Leads" });
    assert.deepEqual(submittableValues(fields, values, "reset"), { limit: null, title: "Leads" });
  });

  test("a form over stored values submits only what changed", () => {
    const stored = { limit: 4, title: "Leads" };
    assert.deepEqual(changedValues({ limit: 4, title: "Leads" }, stored), {});
    assert.deepEqual(changedValues({ limit: null, title: "Leads" }, stored), { limit: null });
    assert.deepEqual(changedValues({ limit: 4, title: "Deals" }, stored), { title: "Deals" });
  });

  test("treats a schema it can't read as having no fields", () => {
    assert.deepEqual(parseObjectSchema({ properties: "nope" }), { fields: [], unsupported: [] });
  });
});
