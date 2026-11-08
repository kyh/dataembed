/**
 * Rows exported from the browser, as CSV or JSON: the SQL console's result and an object's view.
 * Built and downloaded client-side, so an export holds at most `MAX_EXPORT_ROWS`.
 */
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { isDecimalText, valueText } from "@repo/contract/crm/value-text";

/** Rows an export holds at most: past it the export stops and says so. */
export const MAX_EXPORT_ROWS = 50_000;

export const EXPORT_FORMATS = ["csv", "json"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

/** A table to export: its columns' names, and each row's values in column order. */
export interface ExportTable {
  columns: readonly string[];
  rows: readonly (readonly JsonValue[])[];
}

// A spreadsheet runs a cell that starts with one of these as a formula (CSV injection), so such
// a cell is written as text, behind an apostrophe. A plain number (`-12`) is left alone: it
// computes nothing, and an apostrophe would make it text.
const FORMULA_START = /^[=+\-@\t\r]/u;

const csvCell = (value: JsonValue) => {
  const text = valueText(value);
  const safe = FORMULA_START.test(text) && !isDecimalText(text) ? `'${text}` : text;
  return /[",\r\n]/u.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

const CRLF = "\r\n";

/**
 * The table as CSV (RFC 4180): a header row, CRLF line ends, a field quoted when it holds a
 * comma, quote or line break; lists comma-joined and objects as JSON, as the grid shows them.
 */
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

/** The table as a JSON array: one object per row, keyed by column name, values as they are. */
export const toJson = ({ columns, rows }: ExportTable): string => {
  const keys = uniqueKeys(columns);
  const objects = rows.map((row): JsonObject =>
    Object.fromEntries(keys.map((key, index) => [key, row[index] ?? null])),
  );
  return `${JSON.stringify(objects, null, 2)}\n`;
};

/** The file name for an export (`deals-2026-11-08.csv`), from a name of any characters. */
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

/** Saves the table as a file in the viewer's downloads. */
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
