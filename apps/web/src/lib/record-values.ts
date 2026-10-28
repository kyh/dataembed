import { getTextCellValue } from "@repo/datagrid/lib/data-grid-values";

import type { JsonValue } from "@repo/contract/crm/value-schema";

/** A record value as plain text: scalars as-is, lists comma-joined, objects as JSON. */
export const valueText = (value: JsonValue | undefined): string =>
  Array.isArray(value) ? value.map((item) => valueText(item)).join(", ") : getTextCellValue(value);
