import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { NamedAttribute } from "./metadata";
import { resolveAttribute, resolveAttributes, resolveKeyedAttributes } from "./metadata";

/**
 * Attribute references (id, slug, or label as names compare: an object's labels are unique by
 * `nameKey`), without a database.
 */
const attribute = (id: string, slug: string, label: string, isHidden = false): NamedAttribute => ({
  id,
  isHidden,
  label,
  slug,
});

const ATTRIBUTES = [
  attribute("a1", "name", "Name"),
  attribute("a2", "stage", "Pipeline stage"),
  attribute("a3", "street", "Straße"),
  attribute("a4", "owner", "Deal owner"),
  attribute("a5", "secret_score", "Score", true),
  attribute("a6", "region", "Owner"),
];

/** Joins characters, and is seen by nobody (escaped: a formatter keeps it out of the source). */
const ZERO_WIDTH_JOINER = String.fromCodePoint(0x20_0d);

const refusedWith = (message: string) => (error: Error) =>
  "code" in error && error.code === "BAD_REQUEST" && error.message === message;

describe("attribute references", () => {
  test("by id, by slug in any case, or by label whatever its case, width or invisible characters", () => {
    assert.equal(resolveAttribute("Deals", ATTRIBUTES, "a4").id, "a4");
    assert.equal(resolveAttribute("Deals", ATTRIBUTES, " OWNER ").id, "a4");
    for (const label of [
      "deal owner",
      "DEAL OWNER",
      "Ｄｅａｌ ｏｗｎｅｒ",
      `Deal${ZERO_WIDTH_JOINER} owner`,
    ]) {
      assert.equal(resolveAttribute("Deals", ATTRIBUTES, label).id, "a4", JSON.stringify(label));
    }
    assert.equal(resolveAttribute("Deals", ATTRIBUTES, "STRASSE").id, "a3");
    assert.equal(resolveAttribute("Deals", ATTRIBUTES, "pipeline Stage ").id, "a2");
    // A slug wins over another attribute's label.
    assert.equal(resolveAttribute("Deals", ATTRIBUTES, "Owner").id, "a4");
  });

  test("a reference that names nothing is refused with the slugs", () => {
    // Hidden attributes resolve, but aren't offered.
    assert.equal(resolveAttribute("Deals", ATTRIBUTES, "score").id, "a5");
    assert.throws(
      () => resolveAttribute("Deals", ATTRIBUTES, "amount"),
      refusedWith(
        'Deals has no attribute "amount". Its attributes: name, stage, street, owner, region.',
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
      resolveKeyedAttributes("Deals", ATTRIBUTES, { "Deal owner": "Ada", street: "Main" }).map(
        ({ attribute: row, value }) => [row.id, value],
      ),
      [
        ["a4", "Ada"],
        ["a3", "Main"],
      ],
    );
    assert.throws(
      () => resolveKeyedAttributes("Deals", ATTRIBUTES, { NAME: "x", name: "y" }),
      refusedWith("Name is given more than once."),
    );
  });
});
