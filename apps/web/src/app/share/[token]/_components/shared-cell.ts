import type { ReferenceLabels } from "@repo/contract/record/record-schema";
import { referenceIdOf } from "@repo/contract/record/record-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { valueText } from "@repo/contract/value/value-text";
import {
  formatNumberCellValue,
  formatPinnedDate,
  formatPinnedDateTime,
  getNumberCellValue,
} from "@repo/datagrid/lib/data-grid-values";

const LOCALE = "en-US";

export interface SharedCellField {
  identifier: boolean;
  targetObjectId: string | null;
  type: string;
}

const numberText = (value: JsonValue, options: Intl.NumberFormatOptions = {}) =>
  formatNumberCellValue(getNumberCellValue(value), options, LOCALE);

/**
 * A value as text a stranger may read: a reference shows its record's label, never its id
 * (a record without one shows nothing), a date pinned to UTC.
 */
export const sharedCellText = (
  field: SharedCellField,
  value: JsonValue | undefined,
  labels: ReferenceLabels,
) => {
  if (value === undefined || value === null || value === "") {
    return "";
  }

  switch (field.type) {
    case "record_reference": {
      const id = referenceIdOf(value);

      return id === null || field.targetObjectId === null
        ? ""
        : (labels[field.targetObjectId]?.[id] ?? "");
    }

    case "number":
    case "rating": {
      return numberText(value, { useGrouping: !field.identifier });
    }

    case "currency": {
      return numberText(value, { minimumFractionDigits: 2 });
    }

    case "date": {
      return formatPinnedDate(valueText(value));
    }

    case "timestamp": {
      return formatPinnedDateTime(valueText(value));
    }

    case "checkbox": {
      return value === true ? "Yes" : "No";
    }

    case "json": {
      return JSON.stringify(value);
    }

    default: {
      return valueText(value);
    }
  }
};
