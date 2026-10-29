import { getTextCellValue } from "@repo/datagrid/lib/data-grid-values";

import type { JsonValue } from "@repo/contract/crm/value-schema";
import { jsonValueSchema } from "@repo/contract/crm/value-schema";

/** A record value as plain text: scalars as-is, lists comma-joined, objects as JSON. */
export const valueText = (value: JsonValue | undefined): string =>
  Array.isArray(value) ? value.map((item) => valueText(item)).join(", ") : getTextCellValue(value);

/** A JSON field's value as the text it is edited in (`indent` spaces per level); "" for none. */
export const jsonText = (value: JsonValue | undefined, indent?: number): string =>
  value === undefined || value === null ? "" : JSON.stringify(value, null, indent);

/**
 * The value a JSON field's text holds: null for empty text (the field is cleared), undefined for
 * text that isn't JSON.
 */
export const jsonFromText = (text: string): JsonValue | undefined => {
  const trimmed = text.trim();
  if (trimmed === "") {
    return null;
  }
  try {
    const parsed = jsonValueSchema.safeParse(JSON.parse(trimmed));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
};
