/**
 * A field's value as plain text, by its type's binding (`format`): option labels, money, dates
 * pinned to UTC until hydrated (`viewer`: then the viewer's locale and zone). A type without a
 * format, or one this build lacks, reads as the value's text. Empty values read as "". It backs
 * `useHost().fields.format`.
 */
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { valueText } from "@repo/contract/crm/value-text";
import { appRegistry } from "@/plugins/registry";

export const formatFieldValue = (
  attribute: Attribute,
  value: JsonValue | undefined,
  { viewer = false }: { viewer?: boolean } = {},
): string => {
  if (value === undefined || value === null || value === "") {
    return "";
  }
  const format = appRegistry.fieldType(attribute.type)?.binding.format;
  return format ? format(attribute, value, { viewer }) : valueText(value);
};
