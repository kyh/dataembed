import assert from "node:assert/strict";
import { test } from "node:test";

import { singularize } from "./slugs";

test("singularize takes a table's plural label to its singular", () => {
  assert.equal(singularize("Companies"), "Company");
  assert.equal(singularize("Deals"), "Deal");
  assert.equal(singularize("Addresses"), "Address");
  assert.equal(singularize("Boxes"), "Box");
  assert.equal(singularize("Status"), "Status");
  assert.equal(singularize("Constructors"), "Constructor");
});

test("singularize knows the irregular plurals the suffix rules get wrong, in the label's case", () => {
  assert.equal(singularize("People"), "Person");
  assert.equal(singularize("people"), "person");
  assert.equal(singularize("Children"), "Child");
  assert.equal(singularize("Women"), "Woman");
});
