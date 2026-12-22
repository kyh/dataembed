import type { Field } from "../field/field-schema.ts";
import type { DataObject } from "../object/object-schema.ts";
import type { JsonValue } from "../value/value-schema.ts";

export const recordTitle = (
  object: DataObject,
  fields: readonly Field[],
  values: Readonly<Record<string, JsonValue>>,
  format: (field: Field, value: JsonValue | undefined) => string,
) => {
  const label = fields.find((field) => field.id === object.labelFieldId);
  const text = label ? format(label, values[label.id]) : "";

  return text === "" ? `Untitled ${object.labelSingular.toLowerCase()}` : text;
};
