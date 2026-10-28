import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { formatAttributeValue } from "@/lib/format-value";

/** A record's title: its label attribute's value, else "Untitled <object>". */
export const recordTitle = (
  object: CrmObject,
  attributes: Attribute[],
  values: Readonly<Record<string, JsonValue>>,
): string => {
  const label = attributes.find((attribute) => attribute.id === object.labelAttributeId);
  const text = label ? formatAttributeValue(label, values[label.id]) : "";
  return text === "" ? `Untitled ${object.labelSingular.toLowerCase()}` : text;
};
