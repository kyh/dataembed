import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { NamedField } from "./metadata.ts";
import { resolveField, resolveFields, resolveKeyedFields } from "./metadata.ts";

const field = (id: string, slug: string, label: string, hidden = false) =>
  ({
    id,
    hidden,
    label,
    slug,
    type: "text",
  }) satisfies NamedField;

const FIELDS = [
  field("a1", "name", "Name"),
  field("a2", "stage", "Pipeline stage"),
  field("a3", "street", "Straße"),
  field("a4", "owner", "Deal owner"),
  field("a5", "secret_score", "Score", true),
  field("a6", "region", "Owner"),
];

const refusedWith = (message: string) => (error: Error) =>
  "code" in error && error.code === "BAD_REQUEST" && error.message === message;

const noField = (ref: string) =>
  refusedWith(`Deals has no field "${ref}". Its fields: name, stage, street, owner, region.`);

describe("field references", () => {
  test("by id or by slug, as written", () => {
    assert.equal(resolveField("Deals", FIELDS, "a4").id, "a4");
    assert.equal(resolveField("Deals", FIELDS, " owner ").id, "a4");
    assert.equal(resolveField("Deals", FIELDS, "region").id, "a6");
  });

  test("a label names no field: Owner is region's label and, case aside, another field's slug", () => {
    for (const ref of ["Owner", "OWNER", "Deal owner", "deal owner", "Pipeline stage", "Straße"]) {
      assert.throws(() => resolveField("Deals", FIELDS, ref), noField(ref), ref);
    }
  });

  test("a reference that names nothing is refused with the slugs", () => {
    assert.equal(resolveField("Deals", FIELDS, "secret_score").id, "a5");
    assert.throws(() => resolveField("Deals", FIELDS, "amount"), noField("amount"));
  });

  test("one field named twice in a call is refused", () => {
    assert.deepEqual(
      resolveFields("Deals", FIELDS, ["owner", "a1"]).map((row) => row.id),
      ["a4", "a1"],
    );
    assert.throws(
      () => resolveFields("Deals", FIELDS, ["name", "a1"]),
      refusedWith("Name is given more than once."),
    );
    assert.deepEqual(
      resolveKeyedFields("Deals", FIELDS, { owner: "Ada", street: "Main" }).map(
        ({ field: row, value }) => [row.id, value],
      ),
      [
        ["a4", "Ada"],
        ["a3", "Main"],
      ],
    );
    assert.throws(
      () => resolveKeyedFields("Deals", FIELDS, { a1: "x", name: "y" }),
      refusedWith("Name is given more than once."),
    );
  });
});
