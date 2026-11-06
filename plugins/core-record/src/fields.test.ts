import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { makeAttribute } from "@repo/plugin-sdk/testing";

import { fieldsOption, fieldsToShow } from "./fields";

const name = makeAttribute({ slug: "name" });
const stage = makeAttribute({ slug: "stage", type: "select" });
const notes = makeAttribute({ slug: "notes", type: "long_text" });
const secret = makeAttribute({ isHidden: true, slug: "secret" });
const ATTRIBUTES = [name, stage, notes, secret];

const ids = (attributes: readonly { id: string }[]) => attributes.map((attribute) => attribute.id);

describe("fieldsToShow", () => {
  test("shows every visible field, in the object's order, when none is chosen", () => {
    assert.deepEqual(ids(fieldsToShow(ATTRIBUTES, [])), [name.id, stage.id, notes.id]);
  });

  test("shows the chosen fields in the chosen order", () => {
    assert.deepEqual(ids(fieldsToShow(ATTRIBUTES, [notes.id, name.id])), [notes.id, name.id]);
  });

  test("leaves out a chosen field that is hidden, gone or named twice", () => {
    assert.deepEqual(ids(fieldsToShow(ATTRIBUTES, [stage.id, secret.id, "attr-gone", stage.id])), [
      stage.id,
    ]);
  });

  test("falls back to every visible field when none of the chosen ones shows", () => {
    assert.deepEqual(ids(fieldsToShow(ATTRIBUTES, [secret.id, "attr-gone"])), [
      name.id,
      stage.id,
      notes.id,
    ]);
  });
});

describe("fieldsOption", () => {
  test("is empty for every visible field in the object's order, so new fields show too", () => {
    assert.deepEqual(fieldsOption(ATTRIBUTES, [name.id, stage.id, notes.id]), []);
  });

  test("names the fields when some are left out or reordered", () => {
    assert.deepEqual(fieldsOption(ATTRIBUTES, [name.id, notes.id]), [name.id, notes.id]);
    assert.deepEqual(fieldsOption(ATTRIBUTES, [stage.id, name.id, notes.id]), [
      stage.id,
      name.id,
      notes.id,
    ]);
  });
});
