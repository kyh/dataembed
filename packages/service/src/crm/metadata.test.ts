import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { NamedAttribute } from "./metadata";
import { resolveAttribute, resolveAttributes, resolveKeyedAttributes } from "./metadata";

const attribute = (id: string, slug: string, label: string, isHidden = false): NamedAttribute => ({
  id,
  isHidden,
  label,
  slug,
  type: "text",
});

const ATTRIBUTES = [
  attribute("a1", "name", "Name"),
  attribute("a2", "stage", "Pipeline stage"),
  attribute("a3", "street", "Straße"),
  attribute("a4", "owner", "Deal owner"),
  attribute("a5", "secret_score", "Score", true),
  attribute("a6", "region", "Owner"),
];

const refusedWith = (message: string) => (error: Error) =>
  "code" in error && error.code === "BAD_REQUEST" && error.message === message;

const noField = (ref: string) =>
  refusedWith(`Deals has no field "${ref}". Its fields: name, stage, street, owner, region.`);

describe("attribute references", () => {
  test("by id or by slug, as written", () => {
    assert.equal(resolveAttribute("Deals", ATTRIBUTES, "a4").id, "a4");
    assert.equal(resolveAttribute("Deals", ATTRIBUTES, " owner ").id, "a4");
    assert.equal(resolveAttribute("Deals", ATTRIBUTES, "region").id, "a6");
  });

  test("a label names no field: Owner is region's label and, case aside, another field's slug", () => {
    for (const ref of ["Owner", "OWNER", "Deal owner", "deal owner", "Pipeline stage", "Straße"]) {
      assert.throws(() => resolveAttribute("Deals", ATTRIBUTES, ref), noField(ref), ref);
    }
  });

  test("a reference that names nothing is refused with the slugs", () => {
    // Hidden attributes resolve, but aren't offered.
    assert.equal(resolveAttribute("Deals", ATTRIBUTES, "secret_score").id, "a5");
    assert.throws(() => resolveAttribute("Deals", ATTRIBUTES, "amount"), noField("amount"));
  });

  test("one attribute named twice in a call is refused", () => {
    assert.deepEqual(
      resolveAttributes("Deals", ATTRIBUTES, ["owner", "a1"]).map((row) => row.id),
      ["a4", "a1"],
    );
    assert.throws(
      () => resolveAttributes("Deals", ATTRIBUTES, ["name", "a1"]),
      refusedWith("Name is given more than once."),
    );
    assert.deepEqual(
      resolveKeyedAttributes("Deals", ATTRIBUTES, { owner: "Ada", street: "Main" }).map(
        ({ attribute: row, value }) => [row.id, value],
      ),
      [
        ["a4", "Ada"],
        ["a3", "Main"],
      ],
    );
    assert.throws(
      () => resolveKeyedAttributes("Deals", ATTRIBUTES, { a1: "x", name: "y" }),
      refusedWith("Name is given more than once."),
    );
  });
});
