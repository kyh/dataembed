import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { z } from "zod";

import {
  attributeRef,
  attributeRefOptions,
  attributeRefOptionsOfJsonSchema,
  findRef,
  presentAttributeRefs,
  resolveAttributeRefs,
  sanitizeAttributeRefs,
} from "./field-ref";
import { jsonObjectSchema } from "../value/value-schema";

const attributes = [
  { id: "a-stage", label: "Stage", slug: "stage", type: "select" },
  { id: "a-priority", label: "Priority", slug: "priority", type: "select" },
  { id: "a-notes", label: "Notes", slug: "notes", type: "long_text" },
];

const options = z.object({
  fields: z.array(attributeRef()).max(200).default([]).meta({ title: "Fields to show" }),
  groupBy: attributeRef({ types: ["select"] }),
  limit: z.number().default(10),
  nested: z.object({ inner: attributeRef() }).optional(),
  sortBy: attributeRef().optional(),
});

const refs = attributeRefOptions(options);
const slugOf = (id: string) => attributes.find((attribute) => attribute.id === id)?.slug;
const jsonSchema = jsonObjectSchema.parse(z.toJSONSchema(options, { io: "input" }));

describe("attributeRef", () => {
  test("finds single and many references at the top level, and ignores nested ones", () => {
    const expected = new Map([
      ["fields", { many: true, types: [] }],
      ["groupBy", { many: false, types: ["select"] }],
      ["sortBy", { many: false, types: [] }],
    ]);

    assert.deepEqual(refs, expected);
    assert.deepEqual(attributeRefOptionsOfJsonSchema(jsonSchema), expected);
    assert.deepEqual(attributeRefOptionsOfJsonSchema({}), new Map());
  });

  test("a nullable reference is one too", () => {
    const nullable = z.object({
      owner: attributeRef().nullable(),
      watchers: z.array(attributeRef({ types: ["user"] })).nullable(),
    });

    const expected = new Map([
      ["owner", { many: false, types: [] }],
      ["watchers", { many: true, types: ["user"] }],
    ]);

    assert.deepEqual(attributeRefOptions(nullable), expected);
    assert.deepEqual(
      attributeRefOptionsOfJsonSchema(
        jsonObjectSchema.parse(z.toJSONSchema(nullable, { io: "input" })),
      ),
      expected,
    );
  });
});

describe("resolveAttributeRefs", () => {
  test("resolves by slug or id to the attribute's id", () => {
    assert.deepEqual(
      resolveAttributeRefs(
        { fields: ["notes", "a-stage"], groupBy: " stage ", limit: 3, sortBy: "priority" },
        refs,
        attributes,
      ),
      {
        ok: true,
        options: {
          fields: ["a-notes", "a-stage"],
          groupBy: "a-stage",
          limit: 3,
          sortBy: "a-priority",
        },
      },
    );
  });

  test("a label names no field, so a rename can't point a ref at another field", () => {
    const renamed = [
      { id: "a-phase", label: "Phase", slug: "status", type: "select" },
      { id: "a-status", label: "Status", slug: "status_2", type: "select" },
    ];

    assert.equal(findRef(renamed, "status")?.id, "a-phase");
    assert.equal(findRef(renamed, "status_2")?.id, "a-status");
    assert.equal(findRef(renamed, "a-status")?.id, "a-status");

    for (const label of ["Status", "Phase", "STATUS", "phase"]) {
      assert.equal(findRef(renamed, label), null, label);
    }
  });

  test("names what it can't resolve: an unknown name, or a type the field doesn't take", () => {
    const wrongType = resolveAttributeRefs({ groupBy: "notes" }, refs, attributes);
    assert.ok(!wrongType.ok);
    assert.equal(wrongType.reason, "wrong_type");
    assert.equal(wrongType.found?.id, "a-notes");
    assert.deepEqual(
      wrongType.eligible.map((attribute) => attribute.slug),
      ["stage", "priority"],
    );

    const unknown = resolveAttributeRefs({ fields: ["stage", "owner"] }, refs, attributes);
    assert.ok(!unknown.ok);
    assert.deepEqual(
      [unknown.reason, unknown.key, unknown.name, unknown.found],
      ["unknown", "fields", "owner", null],
    );
  });

  test("leaves a value that isn't a reference to the options schema", () => {
    assert.deepEqual(resolveAttributeRefs({ groupBy: 3 }, refs, attributes), {
      ok: true,
      options: { groupBy: 3 },
    });
  });
});

describe("sanitizeAttributeRefs", () => {
  test("drops references to attributes that are gone or retyped, filtering lists", () => {
    const remaining = [
      { id: "a-stage", label: "Stage", slug: "stage", type: "text" },
      { id: "a-notes", label: "Notes", slug: "notes", type: "long_text" },
    ];

    assert.deepEqual(
      sanitizeAttributeRefs(
        { fields: ["a-stage", "a-gone", "a-notes"], groupBy: "a-stage", limit: 3 },
        refs,
        remaining,
      ),
      { fields: ["a-stage", "a-notes"], limit: 3 },
    );
  });
});

describe("presentAttributeRefs", () => {
  test("ids become slugs, and an unknown id stays", () => {
    assert.deepEqual(
      presentAttributeRefs({ fields: ["a-notes", "a-gone"], groupBy: "a-stage" }, refs, slugOf),
      { fields: ["notes", "a-gone"], groupBy: "stage" },
    );
  });
});
