import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { z } from "zod";

import { inputJsonSchema } from "./json-schema.ts";

describe("inputJsonSchema", () => {
  test("a type JSON Schema can't express throws; one it can is converted once", () => {
    assert.throws(() => inputJsonSchema(z.object({ at: z.date() })));
    const input = z.object({ note: z.string() });
    assert.equal(inputJsonSchema(input), inputJsonSchema(input));
  });
});
