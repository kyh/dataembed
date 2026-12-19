import { asciiSlug } from "@repo/contract/text";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { isDecimalText, valueText } from "@repo/contract/value/value-text";
import Papa from "papaparse";

/** Built in the browser, so capped: past it the export stops and says so. */
export const MAX_EXPORT_ROWS = 50_000;

export const EXPORT_FORMATS = [
  { format: "csv", label: "CSV" },
  { format: "json", label: "JSON" },
  { format: "md", label: "Markdown" },
] as const;

/** What selected rows copy as. */
export const COPY_FORMATS = [
  { format: "csv", label: "CSV" },
  { format: "md", label: "Markdown" },
] as const;

export type CopyFormat = (typeof COPY_FORMATS)[number]["format"];

export type ExportFormat = (typeof EXPORT_FORMATS)[number]["format"];

export interface ExportTable {
  columns: readonly string[];
  rows: readonly (readonly JsonValue[])[];
}

// WARNING: CSV injection: a cell starting like a formula is written behind an apostrophe; a plain number is left alone.
const FORMULA_START = /^[=+\-@\t\r]/u;

/** A cell as written before an export guarded it. */
export const unguardFormula = (cell: string) =>
  cell.startsWith("'") && FORMULA_START.test(cell.slice(1)) ? cell.slice(1) : cell;

const guardedText = (value: JsonValue) => {
  const text = valueText(value);

  return FORMULA_START.test(text) && !isDecimalText(text) ? `'${text}` : text;
};

/** RFC 4180, every line ending in CRLF; lists comma-joined and objects as JSON, as the grid shows them. */
export const toCsv = ({ columns, rows }: ExportTable) =>
  `${Papa.unparse({ data: rows.map((row) => row.map(guardedText)), fields: [...columns] })}\r\n`;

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

export const toJson = ({ columns, rows }: ExportTable) => {
  const keys = uniqueKeys(columns);

  const objects = rows.map((row) =>
    Object.fromEntries(keys.map((key, index) => [key, row[index] ?? null])),
  );

  return `${JSON.stringify(objects, null, 2)}\n`;
};

const markdownCell = (value: JsonValue) =>
  valueText(value)
    .replaceAll("\\", "\\\\")
    .replaceAll("|", "\\|")
    .replaceAll(/\r\n|\r|\n/gu, "<br>");

const markdownRow = (cells: readonly string[]) => `| ${cells.join(" | ")} |`;

/** A GitHub-flavored table: pipes escaped, a cell's line breaks as `<br>`, as the grid shows it. */
export const toMarkdown = ({ columns, rows }: ExportTable) =>
  `${[
    markdownRow(columns.map(markdownCell)),
    markdownRow(columns.map(() => "---")),
    ...rows.map((row) => markdownRow(columns.map((_, index) => markdownCell(row[index] ?? null)))),
  ].join("\n")}\n`;

export const tableText = (table: ExportTable, format: CopyFormat) =>
  format === "csv" ? toCsv(table) : toMarkdown(table);

/** `deals-2026-11-08.csv`, from a name of any characters. */
export const exportFileName = (name: string, format: ExportFormat, date: Date) => {
  const base = asciiSlug(name, "-") || "export";

  return `${base}-${date.toISOString().slice(0, 10)}.${format}`;
};

const BOM = "﻿";

const blobOf = (table: ExportTable, format: ExportFormat) => {
  switch (format) {
    case "csv": {
      return new Blob([BOM, toCsv(table)], { type: "text/csv;charset=utf-8" });
    }

    case "json": {
      return new Blob([toJson(table)], { type: "application/json" });
    }

    case "md": {
      return new Blob([toMarkdown(table)], { type: "text/markdown;charset=utf-8" });
    }

    default: {
      return format satisfies never;
    }
  }
};

export const downloadBlob = (blob: Blob, fileName: string) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
};

export const downloadTable = (table: ExportTable, format: ExportFormat, name: string) => {
  downloadBlob(blobOf(table, format), exportFileName(name, format, new Date()));
};
