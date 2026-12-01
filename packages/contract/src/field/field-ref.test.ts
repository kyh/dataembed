import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { z } from "zod";

import { jsonObjectSchema } from "../value/value-schema.ts";
import {
  fieldRef,
  fieldRefOptions,
  fieldRefOptionsOfJsonSchema,
  findRef,
  presentFieldRefs,
  resolveFieldRefs,
  sanitizeFieldRefs,
} from "./field-ref.ts";

const fields = [
  { id: "a-stage", label: "Stage", slug: "stage", type: "select" },
  { id: "a-priority", label: "Priority", slug: "priority", type: "select" },
  { id: "a-notes", label: "Notes", slug: "notes", type: "long_text" },
];

const options = z.object({
  fields: z.array(fieldRef()).max(200).default([]).meta({ title: "Fields to show" }),
  groupBy: fieldRef({ types: ["select"] }),
  limit: z.number().default(10),
  nested: z.object({ inner: fieldRef() }).optional(),
  sortBy: fieldRef().optional(),
});

const refs = fieldRefOptions(options);
const slugOf = (id: string) => fields.find((field) => field.id === id)?.slug;
const jsonSchema = jsonObjectSchema.parse(z.toJSONSchema(options, { io: "input" }));

describe("fieldRef", () => {
  test("finds single and many references at the top level, and ignores nested ones", () => {
    const expected = new Map([
      ["fields", { many: true, types: [] }],
      ["groupBy", { many: false, types: ["select"] }],
      ["sortBy", { many: false, types: [] }],
    ]);

    assert.deepEqual(refs, expected);
    assert.deepEqual(fieldRefOptionsOfJsonSchema(jsonSchema), expected);
    assert.deepEqual(fieldRefOptionsOfJsonSchema({}), new Map());
  });

  test("a nullable reference is one too", () => {
    const nullable = z.object({
      owner: fieldRef().nullable(),
      watchers: z.array(fieldRef({ types: ["user"] })).nullable(),
    });

    const expected = new Map([
      ["owner", { many: false, types: [] }],
      ["watchers", { many: true, types: ["user"] }],
    ]);

    assert.deepEqual(fieldRefOptions(nullable), expected);
    assert.deepEqual(
      fieldRefOptionsOfJsonSchema(
        jsonObjectSchema.parse(z.toJSONSchema(nullable, { io: "input" })),
      ),
      expected,
    );
  });
});

describe("resolveFieldRefs", () => {
  test("resolves by slug or id to the field's id", () => {
    assert.deepEqual(
      resolveFieldRefs(
        { fields: ["notes", "a-stage"], groupBy: " stage ", limit: 3, sortBy: "priority" },
        refs,
        fields,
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
    const wrongType = resolveFieldRefs({ groupBy: "notes" }, refs, fields);
    assert.ok(!wrongType.ok);
    assert.equal(wrongType.reason, "wrong_type");
    assert.equal(wrongType.found?.id, "a-notes");
    assert.deepEqual(
      wrongType.eligible.map((field) => field.slug),
      ["stage", "priority"],
    );

    const unknown = resolveFieldRefs({ fields: ["stage", "owner"] }, refs, fields);
    assert.ok(!unknown.ok);
    assert.deepEqual(
      [unknown.reason, unknown.key, unknown.name, unknown.found],
      ["unknown", "fields", "owner", null],
    );
  });

  test("leaves a value that isn't a reference to the options schema", () => {
    assert.deepEqual(resolveFieldRefs({ groupBy: 3 }, refs, fields), {
      ok: true,
      options: { groupBy: 3 },
    });
  });
});

describe("sanitizeFieldRefs", () => {
  test("drops references to fields that are gone or retyped, filtering lists", () => {
    const remaining = [
      { id: "a-stage", label: "Stage", slug: "stage", type: "text" },
      { id: "a-notes", label: "Notes", slug: "notes", type: "long_text" },
    ];

    assert.deepEqual(
      sanitizeFieldRefs(
        { fields: ["a-stage", "a-gone", "a-notes"], groupBy: "a-stage", limit: 3 },
        refs,
        remaining,
      ),
      { fields: ["a-stage", "a-notes"], limit: 3 },
    );
  });
});

describe("presentFieldRefs", () => {
  test("ids become slugs, and an unknown id stays", () => {
    assert.deepEqual(
      presentFieldRefs({ fields: ["a-notes", "a-gone"], groupBy: "a-stage" }, refs, slugOf),
      { fields: ["notes", "a-gone"], groupBy: "stage" },
    );
  });
});
