// Types the server reads such text as, so the rows import into the new table as they are.
import type { CoreAttributeType } from "@repo/contract/crm/attribute-schema";
import { isCalendarDate } from "@repo/contract/crm/value-schema";
import { isEmailText, isIsoTimestamp, isNumericText } from "@repo/contract/crm/value-text";
import { MAX_LABEL_LENGTH } from "@repo/contract/object/object-schema";
import type { NewColumn } from "@repo/contract/schema/schema-op-schema";
import {
  columnNameSchema,
  MAX_SQL_NAME_LENGTH,
  NEW_TABLE_COLUMNS,
  toSqlName,
} from "@repo/contract/schema/schema-op-schema";
import { cutText } from "@repo/contract/text";

import type { CsvTable } from "./parse-csv";

/** Longer than this, or on several lines, a column's values are long text. */
const SHORT_TEXT_CHARS = 200;
const URL = /^https?:\/\/\S+$/iu;

/** The types inference picks from, most specific first; text fits anything. */
const CANDIDATES: readonly [CoreAttributeType, (value: string) => boolean][] = [
  ["checkbox", (value) => value === "true" || value === "false"],
  // A leading zero (a postcode, an account number) is text a number would lose.
  ["number", (value) => isNumericText(value) && !/^[-+]?0\d/u.test(value)],
  ["date", isCalendarDate],
  ["timestamp", isIsoTimestamp],
  ["email", isEmailText],
  ["url", (value) => URL.test(value)],
  ["text", (value) => value.length <= SHORT_TEXT_CHARS && !/[\r\n]/u.test(value)],
];

export const inferType = (values: readonly string[]): CoreAttributeType => {
  const filled = values.map((value) => value.trim()).filter((value) => value !== "");
  if (filled.length === 0) {
    return "text";
  }
  const found = CANDIDATES.find(([, fits]) => filled.every(fits));
  return found ? found[0] : "long_text";
};

/** One a new table has already (`id`, `created_at`) is `source_<name>`; a repeat gets `_2`, … */
const columnNamesOf = (headers: readonly string[]) => {
  const reserved: ReadonlySet<string> = new Set(NEW_TABLE_COLUMNS);
  const taken = new Set(reserved);
  return headers.map((header, index) => {
    const name = toSqlName(header) || `column_${index + 1}`;
    const base = reserved.has(name) ? `source_${name}` : name;
    let candidate = base;
    for (
      let suffix = 2;
      taken.has(candidate) || !columnNameSchema.safeParse(candidate).success;
      suffix += 1
    ) {
      candidate = `${base.slice(0, MAX_SQL_NAME_LENGTH - String(suffix).length - 1)}_${suffix}`;
    }
    taken.add(candidate);
    return candidate;
  });
};

export const inferColumns = (table: CsvTable): NewColumn[] => {
  const names = columnNamesOf(table.headers);
  return table.headers.map((header, index) => {
    const name = names[index] ?? `column_${index + 1}`;
    return {
      config: {},
      label: cutText(header.trim(), MAX_LABEL_LENGTH) || name,
      name,
      type: inferType(table.rows.map((row) => row[index] ?? "")),
    };
  });
};
