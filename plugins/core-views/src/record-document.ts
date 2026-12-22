import type { Field } from "@repo/contract/field/field-schema";
import type { DataRecord } from "@repo/contract/record/record-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";

/** A record as JSON keyed by its fields' slugs, empty ones included: what the card shows. */
export const recordDocument = (row: DataRecord, fields: readonly Pick<Field, "id" | "slug">[]) => {
  const document: JsonObject = {};

  for (const field of fields) {
    document[field.slug] = row.values[field.id] ?? null;
  }

  return document;
};
