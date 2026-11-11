// The JSON Schema of a plugin's zod schema (settings, options, action inputs), as clients and
// agents read it. Converted once per schema: plugin schemas are module constants.
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import { z } from "zod";

type Unrepresentable = "any" | "throw";

const converted: Record<Unrepresentable, WeakMap<z.ZodType, JsonObject>> = {
  any: new WeakMap(),
  throw: new WeakMap(),
};

/**
 * The input side, so a key with a default is optional to send. `unrepresentable: "any"` turns a
 * type JSON Schema can't express into `{}` instead of throwing.
 */
export const inputJsonSchema = (
  schema: z.ZodType,
  { unrepresentable = "throw" }: { unrepresentable?: Unrepresentable } = {},
): JsonObject => {
  const cache = converted[unrepresentable];
  const known = cache.get(schema);
  if (known) {
    return known;
  }
  const json = jsonObjectSchema.parse(z.toJSONSchema(schema, { io: "input", unrepresentable }));
  cache.set(schema, json);
  return json;
};
