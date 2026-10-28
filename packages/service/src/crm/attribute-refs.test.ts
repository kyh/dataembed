import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { NamedAttribute } from "./metadata";
import { resolveAttribute, resolveAttributes, resolveKeyedAttributes } from "./metadata";

/** Attribute references (id, slug, or a label exactly one attribute has), without a database. */
const attribute = (id: string, slug: string, label: string, isHidden = false): NamedAttribute => ({
  id,
  isHidden,
  label,
  slug,
});

const ATTRIBUTES = [
  attribute("a1", "name", "Name"),
  attribute("a2", "stage", "Pipeline stage"),
  attribute("a3", "stage_2", "Pipeline stage"),
  attribute("a4", "owner", "Deal owner"),
  attribute("a5", "secret_score", "Score", true),
  attribute("a6", "region", "Owner"),
];

const refusedWith = (message: string) => (error: Error) =>
  "code" in error && error.code === "BAD_REQUEST" && error.message === message;

describe("attribute references", () => {
  test("by id, by slug in any case, or by a label exactly one attribute has", () => {
    assert.equal(resolveAttribute("Deals", ATTRIBUTES, "a4").id, "a4");
    assert.equal(resolveAttribute("Deals", ATTRIBUTES, " OWNER ").id, "a4");
    assert.equal(resolveAttribute("Deals", ATTRIBUTES, "deal owner").id, "a4");
    // A slug wins over another attribute's label.
    assert.equal(resolveAttribute("Deals", ATTRIBUTES, "Owner").id, "a4");
  });

  test("a label several attributes have, or nothing they have, is refused with the slugs", () => {
    assert.throws(
      () => resolveAttribute("Deals", ATTRIBUTES, "pipeline Stage "),
      refusedWith(
        '"pipeline Stage" is the label of several attributes of Deals (stage, stage_2). Name one by its slug.',
      ),
    );
    // Hidden attributes resolve, but aren't offered.
    assert.equal(resolveAttribute("Deals", ATTRIBUTES, "score").id, "a5");
    assert.throws(
      () => resolveAttribute("Deals", ATTRIBUTES, "amount"),
      refusedWith(
        'Deals has no attribute "amount". Its attributes: name, stage, stage_2, owner, region.',
      ),
    );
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
      resolveKeyedAttributes("Deals", ATTRIBUTES, { "Deal owner": "Ada", stage_2: "won" }).map(
        ({ attribute: row, value }) => [row.id, value],
      ),
      [
        ["a4", "Ada"],
        ["a3", "won"],
      ],
    );
    assert.throws(
      () => resolveKeyedAttributes("Deals", ATTRIBUTES, { NAME: "x", name: "y" }),
      refusedWith("Name is given more than once."),
    );
  });
});
