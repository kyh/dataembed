import type { JsonObject } from "@repo/contract/value/value-schema";
import { jsonObjectSchema } from "@repo/contract/value/value-schema";
import { z } from "zod";

const converted = new WeakMap<z.ZodType, JsonObject>();

/** The input side, so a key with a default is optional to send; a type it can't express throws. */
export const inputJsonSchema = (schema: z.ZodType) => {
  const known = converted.get(schema);

  if (known) {
    return known;
  }

  const json = jsonObjectSchema.parse(z.toJSONSchema(schema, { io: "input" }));
  converted.set(schema, json);

  return json;
};
