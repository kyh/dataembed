import { z } from "zod";

import { fieldTypeSchema } from "../field/field-schema.ts";
import type { JsonValue } from "../value/value-schema.ts";
import { isJsonObject } from "../value/value-schema.ts";

const slotSchema = z.union([
  z.strictObject({ $object: z.string().regex(/^[a-z][\w-]*$/u) }),
  z.strictObject({
    $field: z.string().regex(/^[a-z][\w-]*\.[a-z][\w-]*$/u),
    types: z.array(fieldTypeSchema).min(1).optional(),
  }),
]);

export type Slot = z.infer<typeof slotSchema>;

/** The role a slot names: `deal` for both `{ $object: "deal" }` and `{ $field: "deal.amount" }`. */
export const slotRoleOf = (slot: Slot) =>
  "$object" in slot ? slot.$object : slot.$field.slice(0, slot.$field.indexOf("."));

/**
 * Each slot in a template, swapped for what `resolve` gives it: null for a value that looks like a
 * slot but isn't one. Only whole JSON values are slots; SQL, markup and instructions stay literal.
 */
export const mapSlots: (
  value: JsonValue,
  resolve: (slot: Slot | null) => JsonValue,
) => JsonValue = (value, resolve) => {
  if (Array.isArray(value)) {
    return value.map((item) => mapSlots(item, resolve));
  }

  if (!isJsonObject(value)) {
    return value;
  }

  if ("$object" in value || "$field" in value) {
    return resolve(slotSchema.safeParse(value).data ?? null);
  }

  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, mapSlots(item, resolve)]),
  );
};
