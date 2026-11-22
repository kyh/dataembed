import type { AttributeType } from "@repo/contract/field/field-schema";
import { isCalendarDate } from "@repo/contract/value/value-schema";
import { isEmailText, isIsoTimestamp, isNumericText } from "@repo/contract/value/value-text";
import { MAX_LABEL_LENGTH } from "@repo/contract/object/object-schema";
import {
  columnNameSchema,
  MAX_SQL_NAME_LENGTH,
  NEW_TABLE_COLUMNS,
  toSqlName,
} from "@repo/contract/schema/schema-change-schema";
import { cutText } from "@repo/contract/text";

import type { CsvTable } from "./parse-csv";

const SHORT_TEXT_CHARS = 200;
const URL = /^https?:\/\/\S+$/iu;

const CANDIDATES: readonly [AttributeType, (value: string) => boolean][] = [
  ["checkbox", (value) => value === "true" || value === "false"],
  ["number", (value) => isNumericText(value) && !/^[-+]?0\d/u.test(value)],
  ["date", isCalendarDate],
  ["timestamp", isIsoTimestamp],
  ["email", isEmailText],
  ["url", (value) => URL.test(value)],
  ["text", (value) => value.length <= SHORT_TEXT_CHARS && !/[\r\n]/u.test(value)],
];

export const inferType = (values: readonly string[]) => {
  const filled = values.flatMap((value) => {
    const trimmed = value.trim();

    return trimmed === "" ? [] : [trimmed];
  });

  if (filled.length === 0) {
    return "text" satisfies AttributeType;
  }

  const found = CANDIDATES.find(([, fits]) => filled.every(fits));

  return (found ? found[0] : "long_text") satisfies AttributeType;
};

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

export const inferColumns = (table: CsvTable) => {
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
