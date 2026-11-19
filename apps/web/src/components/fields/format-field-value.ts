import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { valueText } from "@repo/contract/crm/value-text";
import { appRegistry } from "@/plugins/registry";

export const formatFieldValue = (
  attribute: Attribute,
  value: JsonValue | undefined,
  { viewer = false }: { viewer?: boolean } = {},
) => {
  if (value === undefined || value === null || value === "") {
    return "";
  }

  const format = appRegistry.fieldType(attribute.type)?.binding.format;

  return format ? format(attribute, value, { viewer }) : valueText(value);
};
