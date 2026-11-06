import type { Attribute } from "../crm/attribute-schema";
import type { JsonValue } from "../crm/value-schema";
import type { CrmObject } from "../object/object-schema";

/**
 * A record's title: its label attribute's value as `format` writes it (the app's field
 * formatter, so option labels, money and dates read as the record's fields show them), else
 * "Untitled <object>".
 */
export const recordTitle = (
  object: CrmObject,
  attributes: readonly Attribute[],
  values: Readonly<Record<string, JsonValue>>,
  format: (attribute: Attribute, value: JsonValue | undefined) => string,
): string => {
  const label = attributes.find((attribute) => attribute.id === object.labelAttributeId);
  const text = label ? format(label, values[label.id]) : "";
  return text === "" ? `Untitled ${object.labelSingular.toLowerCase()}` : text;
};
