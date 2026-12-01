import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { makeField } from "@repo/plugin-sdk/testing";

import { fieldsOption, fieldsToShow } from "./fields.ts";

const name = makeField({ slug: "name" });
const stage = makeField({ slug: "stage", type: "select" });
const notes = makeField({ slug: "notes", type: "long_text" });
const secret = makeField({ hidden: true, slug: "secret" });
const FIELDS = [name, stage, notes, secret];

const ids = (fields: readonly { id: string }[]) => fields.map((field) => field.id);

describe("fieldsToShow", () => {
  test("shows every visible field, in the object's order, when none is chosen", () => {
    assert.deepEqual(ids(fieldsToShow(FIELDS, [])), [name.id, stage.id, notes.id]);
  });

  test("shows the chosen fields in the chosen order", () => {
    assert.deepEqual(ids(fieldsToShow(FIELDS, [notes.id, name.id])), [notes.id, name.id]);
  });

  test("leaves out a chosen field that is hidden, gone or named twice", () => {
    assert.deepEqual(ids(fieldsToShow(FIELDS, [stage.id, secret.id, "field-gone", stage.id])), [
      stage.id,
    ]);
  });

  test("falls back to every visible field when none of the chosen ones shows", () => {
    assert.deepEqual(ids(fieldsToShow(FIELDS, [secret.id, "field-gone"])), [
      name.id,
      stage.id,
      notes.id,
    ]);
  });
});

describe("fieldsOption", () => {
  test("is empty for every visible field in the object's order, so new fields show too", () => {
    assert.deepEqual(fieldsOption(FIELDS, [name.id, stage.id, notes.id]), []);
  });

  test("names the fields when some are left out or reordered", () => {
    assert.deepEqual(fieldsOption(FIELDS, [name.id, notes.id]), [name.id, notes.id]);
    assert.deepEqual(fieldsOption(FIELDS, [stage.id, name.id, notes.id]), [
      stage.id,
      name.id,
      notes.id,
    ]);
  });
});
