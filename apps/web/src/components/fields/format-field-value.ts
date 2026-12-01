import type { Field } from "@repo/contract/field/field-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { valueText } from "@repo/contract/value/value-text";

import { appRegistry } from "#/plugin-host/registry.ts";

export const formatFieldValue = (
  field: Field,
  value: JsonValue | undefined,
  { viewer = false }: { viewer?: boolean } = {},
) => {
  if (value === undefined || value === null || value === "") {
    return "";
  }

  const format = appRegistry.fieldType(field.type)?.binding.format;

  return format ? format(field, value, { viewer }) : valueText(value);
};
