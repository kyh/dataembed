import { z } from "zod";

import type { JsonValue } from "@repo/contract/crm/value-schema";

const scalarSchema = z.union([z.string(), z.number(), z.boolean()]);

/** A record value as plain text: scalars as-is, lists comma-joined, objects as JSON. */
export const valueText = (value: JsonValue | undefined): string => {
  if (value === undefined || value === null) {
    return "";
  }
  if (Array.isArray(value)) {
    return value.map((item) => valueText(item)).join(", ");
  }
  const scalar = scalarSchema.safeParse(value);
  return scalar.success ? String(scalar.data) : JSON.stringify(value);
};
