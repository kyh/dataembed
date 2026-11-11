import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { z } from "zod";

import type { JsonObject } from "../crm/value-schema";
import {
  layoutDocSchema,
  layoutOpSchema,
  layoutTargetInput,
  MAX_LAYOUT_SECTIONS,
  saveLayoutForEveryoneInput,
  updateLayoutInput,
} from "./layout-schema";

/** Whether `schema` takes `input`, as it would come in over the wire. */
const parses = (schema: z.ZodType, input: JsonObject) => schema.safeParse(input).success;

describe("layout inputs", () => {
  test("a record page names its object; the shell and home don't", () => {
    const targets: [z.ZodType, JsonObject][] = [
      [layoutTargetInput, {}],
      [saveLayoutForEveryoneInput, { promote: true }],
    ];
    for (const [schema, rest] of targets) {
      assert.equal(parses(schema, { ...rest, object: "companies", surface: "record" }), true);
      assert.equal(parses(schema, { ...rest, surface: "record" }), false);
      assert.equal(parses(schema, { ...rest, surface: "home" }), true);
      assert.equal(parses(schema, { ...rest, object: "companies", surface: "shell" }), false);
    }
    const refused = layoutTargetInput.safeParse({ surface: "record" });
    assert.deepEqual(refused.error?.issues[0]?.path, ["object"]);
    assert.equal(
      parses(updateLayoutInput, { object: "deals", ops: [{ op: "reset" }], surface: "home" }),
      false,
    );
  });

  test("saving for everyone promotes, applies ops, or both", () => {
    const home = { surface: "home" };
    assert.equal(parses(saveLayoutForEveryoneInput, home), false);
    assert.equal(parses(saveLayoutForEveryoneInput, { ...home, promote: true }), true);
    assert.equal(
      parses(saveLayoutForEveryoneInput, { ...home, promote: ["core-home/objects"] }),
      true,
    );
    assert.equal(parses(saveLayoutForEveryoneInput, { ...home, promote: false }), false);
    assert.equal(parses(saveLayoutForEveryoneInput, { ...home, ops: [{ op: "reset" }] }), true);
  });

  test("ops are strict, take before or after (not both), and a reset takes an optional id", () => {
    assert.equal(parses(layoutOpSchema, { id: "core-record/fields", op: "hide" }), true);
    assert.equal(
      parses(layoutOpSchema, { id: "core-record/fields", op: "hide", slot: "x" }),
      false,
    );
    assert.equal(parses(layoutOpSchema, { id: "fields", op: "hide" }), false);
    assert.equal(
      parses(layoutOpSchema, {
        after: "core-record/related",
        before: "core-record/activity",
        id: "core-record/fields",
        op: "move",
      }),
      false,
    );
    assert.equal(
      parses(layoutOpSchema, {
        after: "core-record/related",
        id: "core-record/fields",
        op: "show",
      }),
      true,
    );
    assert.equal(parses(layoutOpSchema, { op: "reset" }), true);
    assert.equal(parses(layoutOpSchema, { id: "core-record/fields", op: "reset" }), true);
    assert.equal(parses(updateLayoutInput, { ops: [], surface: "home" }), false);
  });

  test("a document is strict and bounded", () => {
    assert.equal(parses(layoutDocSchema, { items: {}, order: {} }), true);
    assert.equal(parses(layoutDocSchema, { items: {}, order: {}, version: 2 }), false);
    assert.equal(
      parses(layoutDocSchema, {
        items: { "core-nav/home": { hidden: true, wide: true } },
        order: {},
      }),
      false,
    );
    assert.equal(parses(layoutDocSchema, { items: {}, order: { "nowhere.slot": [] } }), false);
    const items = Object.fromEntries(
      Array.from({ length: MAX_LAYOUT_SECTIONS + 1 }, (_, index) => [
        `bulk/s${index}`,
        { hidden: true },
      ]),
    );
    assert.equal(parses(layoutDocSchema, { items, order: {} }), false);
  });
});
