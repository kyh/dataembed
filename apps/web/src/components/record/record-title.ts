import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { formatFieldValue } from "@/components/fields/format-field-value";

/** A record's title: its label attribute's value, else "Untitled <object>". */
export const recordTitle = (
  object: CrmObject,
  attributes: Attribute[],
  values: Readonly<Record<string, JsonValue>>,
): string => {
  const label = attributes.find((attribute) => attribute.id === object.labelAttributeId);
  const text = label ? formatFieldValue(label, values[label.id]) : "";
  return text === "" ? `Untitled ${object.labelSingular.toLowerCase()}` : text;
};
