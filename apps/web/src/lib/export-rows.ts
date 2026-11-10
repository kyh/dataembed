import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { isDecimalText, valueText } from "@repo/contract/crm/value-text";

/** Built in the browser, so capped: past it the export stops and says so. */
export const MAX_EXPORT_ROWS = 50_000;

export const EXPORT_FORMATS = ["csv", "json"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export interface ExportTable {
  columns: readonly string[];
  rows: readonly (readonly JsonValue[])[];
}

// CSV injection: such a cell is written behind an apostrophe. A plain number (`-12`) is left alone:
// it computes nothing, and an apostrophe would make it text.
const FORMULA_START = /^[=+\-@\t\r]/u;

/** A cell as written before an export guarded it. */
export const unguardFormula = (cell: string) =>
  cell.startsWith("'") && FORMULA_START.test(cell.slice(1)) ? cell.slice(1) : cell;

const csvCell = (value: JsonValue) => {
  const text = valueText(value);
  const safe = FORMULA_START.test(text) && !isDecimalText(text) ? `'${text}` : text;
  return /[",\r\n]/u.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

const CRLF = "\r\n";

/** RFC 4180; lists comma-joined and objects as JSON, as the grid shows them. */
export const toCsv = ({ columns, rows }: ExportTable): string =>
  [columns, ...rows].map((row) => row.map(csvCell).join(",")).join(CRLF) + CRLF;

/** Column names as JSON keys: a repeated one (two `count` columns) gets `_2`, `_3`, … */
const uniqueKeys = (columns: readonly string[]) => {
  const taken = new Set<string>();
  return columns.map((column) => {
    let key = column;
    for (let suffix = 2; taken.has(key); suffix += 1) {
      key = `${column}_${suffix}`;
    }
    taken.add(key);
    return key;
  });
};

export const toJson = ({ columns, rows }: ExportTable): string => {
  const keys = uniqueKeys(columns);
  const objects = rows.map((row): JsonObject =>
    Object.fromEntries(keys.map((key, index) => [key, row[index] ?? null])),
  );
  return `${JSON.stringify(objects, null, 2)}\n`;
};

/** `deals-2026-11-08.csv`, from a name of any characters. */
export const exportFileName = (name: string, format: ExportFormat, date: Date) => {
  const base =
    name
      .normalize("NFKD")
      .replaceAll(/\p{M}/gu, "")
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/gu, "-")
      .replaceAll(/^-+|-+$/gu, "") || "export";
  return `${base}-${date.toISOString().slice(0, 10)}.${format}`;
};

// Excel reads a CSV as UTF-8 only behind a byte order mark.
const BOM = "﻿";

export const downloadTable = (table: ExportTable, format: ExportFormat, name: string) => {
  const blob =
    format === "csv"
      ? new Blob([BOM, toCsv(table)], { type: "text/csv;charset=utf-8" })
      : new Blob([toJson(table)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = exportFileName(name, format, new Date());
  link.click();
  // Firefox cancels a download whose URL is revoked before the click's task has run.
  setTimeout(() => URL.revokeObjectURL(url), 0);
};
