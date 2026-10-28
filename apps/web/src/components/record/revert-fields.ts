import { getIsSameJsonValue } from "@repo/datagrid/lib/data-grid-values";

import type { JsonValue } from "@repo/contract/crm/value-schema";

/**
 * Undoes one failed save while other saves to the same record are in flight. Each field it wrote
 * goes back to what it held before that save started — but only where the record still shows this
 * save's value: a field another save has changed since keeps that save's value, and fields this
 * save never touched are left alone.
 */
export const revertFields = (
  current: Readonly<Record<string, JsonValue>>,
  before: Readonly<Record<string, JsonValue>> | undefined,
  written: Readonly<Record<string, JsonValue>>,
) => {
  const undone = (key: string, value: JsonValue) =>
    key in written && getIsSameJsonValue(value, written[key]);
  return Object.fromEntries(
    Object.entries(current).flatMap(([key, value]): [string, JsonValue][] => {
      if (!undone(key, value)) {
        return [[key, value]];
      }
      const previous = before?.[key];
      // A field that had no value before the save goes back to having none.
      return previous === undefined ? [] : [[key, previous]];
    }),
  );
};
