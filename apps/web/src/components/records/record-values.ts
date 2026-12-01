import type { Field } from "@repo/contract/field/field-schema";
import { hasLiveColumn } from "@repo/contract/field/field-schema";
import type { CrmRecord } from "@repo/contract/record/record-schema";
import type { JsonObject, JsonValue } from "@repo/contract/value/value-schema";
import { isJsonObject } from "@repo/contract/value/value-schema";
import { valueText } from "@repo/contract/value/value-text";

/** A value whole: JSON laid out, an array one item to a line, anything else as its text. */
export const peekText = (field: Pick<Field, "type">, value: JsonValue | undefined) => {
  if (value === undefined || value === null || value === "") {
    return "";
  }

  if (field.type === "json" || Array.isArray(value) || isJsonObject(value)) {
    return JSON.stringify(value, null, 2);
  }

  return valueText(value);
};

/** A record as JSON keyed by its fields' slugs, empty ones included: what the card shows. */
export const recordDocument = (row: CrmRecord, fields: readonly Pick<Field, "id" | "slug">[]) => {
  const document: JsonObject = {};

  for (const field of fields) {
    document[field.slug] = row.values[field.id] ?? null;
  }

  return document;
};

/** What a copy of the record starts with: every value a create takes, but its key's. */
export const duplicateValuesOf = (fields: readonly Field[], row: CrmRecord) => {
  const values: Record<string, JsonValue> = {};

  for (const field of fields) {
    const value = row.values[field.id];

    if (
      field.writable.create &&
      !field.isPrimaryKey &&
      hasLiveColumn(field) &&
      value !== undefined &&
      value !== null
    ) {
      values[field.id] = value;
    }
  }

  return values;
};
