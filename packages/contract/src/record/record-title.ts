import type { Attribute } from "../crm/attribute-schema";
import type { JsonValue } from "../crm/value-schema";
import type { CrmObject } from "../object/object-schema";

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
