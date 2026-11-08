/**
 * The columns a new table from a CSV file gets: a field type each column's values all fit, and a
 * column name from its header. The types are the ones the server reads such text as, so the rows
 * import into the table as they are.
 */
import type { CoreAttributeType } from "@repo/contract/crm/attribute-schema";
import { isCalendarDate } from "@repo/contract/crm/value-schema";
import { isIsoTimestamp, isNumericText } from "@repo/contract/crm/value-text";
import type { NewColumn } from "@repo/contract/schema/schema-op-schema";
import {
  columnNameSchema,
  NEW_TABLE_COLUMNS,
  toSqlName,
} from "@repo/contract/schema/schema-op-schema";

import type { CsvTable } from "./parse-csv";

/** Longer than this, or on several lines, a column's values are long text. */
const SHORT_TEXT_CHARS = 200;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const URL = /^https?:\/\/\S+$/iu;

/** The types inference picks from, most specific first; text fits anything. */
const CANDIDATES: readonly [CoreAttributeType, (value: string) => boolean][] = [
  ["checkbox", (value) => value === "true" || value === "false"],
  // A leading zero (a postcode, an account number) is text a number would lose.
  ["number", (value) => isNumericText(value) && !/^[-+]?0\d/u.test(value)],
  ["date", isCalendarDate],
  ["timestamp", isIsoTimestamp],
  ["email", (value) => EMAIL.test(value)],
  ["url", (value) => URL.test(value)],
  ["text", (value) => value.length <= SHORT_TEXT_CHARS && !/[\r\n]/u.test(value)],
];

/** The type every non-blank value fits (text for a column of blanks), else long text. */
export const inferType = (values: readonly string[]): CoreAttributeType => {
  const filled = values.map((value) => value.trim()).filter((value) => value !== "");
  if (filled.length === 0) {
    return "text";
  }
  const found = CANDIDATES.find(([, fits]) => filled.every(fits));
  return found ? found[0] : "long_text";
};

const MAX_LABEL_CHARS = 80;
const MAX_NAME_CHARS = 63;

/**
 * A column name for each header: its SQL form (`toSqlName`), `column_N` when that is empty; one a
 * new table has already (`id`, `created_at`) is `source_<name>`; a repeat gets `_2`, `_3`, …
 */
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
      candidate = `${base.slice(0, MAX_NAME_CHARS - String(suffix).length - 1)}_${suffix}`;
    }
    taken.add(candidate);
    return candidate;
  });
};

/** The new table's columns, one per header, in order: its name, its header as label, its type. */
export const inferColumns = (table: CsvTable): NewColumn[] => {
  const names = columnNamesOf(table.headers);
  return table.headers.map((header, index) => {
    const name = names[index] ?? `column_${index + 1}`;
    return {
      config: {},
      label: header.trim().slice(0, MAX_LABEL_CHARS) || name,
      name,
      type: inferType(table.rows.map((row) => row[index] ?? "")),
    };
  });
};
