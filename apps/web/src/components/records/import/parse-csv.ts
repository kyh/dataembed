import Papa from "papaparse";
import { z } from "zod";

import { formatCount, pluralNoun } from "@repo/contract/text";

import { MAX_EXPORT_ROWS } from "@/lib/export-rows";

/** Rows a file may hold: past it the import refuses it, as an export stops there. */
export const MAX_IMPORT_FILE_ROWS = MAX_EXPORT_ROWS;

export interface CsvTable {
  /** The header row's names; a blank one is "Column N". */
  headers: readonly string[];
  /** Each row's cells in header order, as many as there are headers. */
  rows: readonly (readonly string[])[];
}

const rowSchema = z.array(z.string());

/** Spreadsheets save UTF-8 with a byte order mark, which would join the first header's name. */
const BOM = String.fromCodePoint(0xfe_ff);

export const parseCsv = (text: string): CsvTable => {
  const parsed = Papa.parse<unknown>(text.startsWith(BOM) ? text.slice(BOM.length) : text, {
    skipEmptyLines: "greedy",
  });
  // A file of one column has no delimiter to detect, which isn't wrong.
  const problem = parsed.errors.find((error) => error.code !== "UndetectableDelimiter");
  if (problem) {
    throw new Error(
      problem.row === undefined ? problem.message : `Row ${problem.row + 1}: ${problem.message}`,
    );
  }
  const count = parsed.data.length - 1;
  if (count > MAX_IMPORT_FILE_ROWS) {
    throw new Error(`The file has ${count} rows: import at most ${MAX_IMPORT_FILE_ROWS} at once.`);
  }
  const [header, ...rows] = parsed.data.map((row) => rowSchema.parse(row));
  if (!header || rows.length === 0) {
    throw new Error("The file has no rows under its header row.");
  }
  return {
    headers: header.map((name, index) => name.trim() || `Column ${index + 1}`),
    rows: rows.map((row) => header.map((_, index) => row[index] ?? "")),
  };
};

export const rowsLabel = (count: number) => `${formatCount(count)} ${pluralNoun(count, "row")}`;

export const readCsvFile = async (file: File): Promise<CsvTable> => parseCsv(await file.text());
