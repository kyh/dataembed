import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { z } from "zod";

import { inputJsonSchema } from "./json-schema";

describe("inputJsonSchema", () => {
  test("a type JSON Schema can't express throws, or shows as {} when asked", () => {
    const input = z.object({ at: z.date(), note: z.string() });
    assert.throws(() => inputJsonSchema(input));
    const lenient = inputJsonSchema(input, { unrepresentable: "any" });
    assert.deepEqual(
      z.object({ properties: z.record(z.string(), z.unknown()) }).parse(lenient).properties,
      { at: {}, note: { type: "string" } },
    );
    assert.equal(inputJsonSchema(input, { unrepresentable: "any" }), lenient, "converted once");
  });
});
