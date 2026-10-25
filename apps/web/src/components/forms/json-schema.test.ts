import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { z } from "zod";

import type { JsonObject } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";

import {
  defaultValuesOf,
  fieldError,
  humanizeKey,
  parseObjectSchema,
  submittableValues,
} from "./json-schema";

/** The JSON Schema a plugin action's zod input becomes on the wire. */
const schemaOf = (schema: z.ZodType): JsonObject => jsonObjectSchema.parse(z.toJSONSchema(schema));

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
        ["mode", "enum", true],
        ["notes", "text", false],
        ["onlyEmpty", "boolean", true],
        ["query", "text", true],
      ],
    );
    assert.deepEqual(unsupported, ["tags"]);
    const notes = fields.find((field) => field.key === "notes");
    const query = fields.find((field) => field.key === "query");
    assert.equal(notes?.kind === "text" && notes.multiline, true);
    assert.equal(query?.kind === "text" && query.multiline, false);
    assert.deepEqual(defaultValuesOf(schema, fields), { mode: "fast", onlyEmpty: true });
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

  test("treats a schema it can't read as having no fields", () => {
    assert.deepEqual(parseObjectSchema({ properties: "nope" }), { fields: [], unsupported: [] });
  });

  test("humanizes property keys", () => {
    assert.equal(humanizeKey("onlyEmpty"), "Only empty");
    assert.equal(humanizeKey("max_results"), "Max results");
  });
});
