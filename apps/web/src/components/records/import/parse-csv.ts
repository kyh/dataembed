/**
 * A CSV file as the import reads it, in the browser: its header row and its rows, every cell as
 * text. The delimiter is detected; blank lines are left out.
 */
import Papa from "papaparse";
import { z } from "zod";

import { formatCount, pluralNoun } from "@repo/contract/text";

/** Rows a file may hold: past it the import refuses it, as an export stops there. */
export const MAX_IMPORT_FILE_ROWS = 50_000;

export interface CsvTable {
  /** The header row's names; a blank one is "Column N". */
  headers: readonly string[];
  /** Each row's cells in header order, as many as there are headers. */
  rows: readonly (readonly string[])[];
}

const rowSchema = z.array(z.string());

/** Spreadsheets save UTF-8 with a byte order mark, which would join the first header's name. */
const BOM = String.fromCodePoint(0xfe_ff);

/** The table `text` holds; an Error saying what is wrong with it otherwise. */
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
  const [header, ...rows] = parsed.data.map((row) => rowSchema.parse(row));
  if (!header || rows.length === 0) {
    throw new Error("The file has no rows under its header row.");
  }
  if (rows.length > MAX_IMPORT_FILE_ROWS) {
    throw new Error(
      `The file has ${rows.length} rows: import at most ${MAX_IMPORT_FILE_ROWS} at once.`,
    );
  }
  return {
    headers: header.map((name, index) => name.trim() || `Column ${index + 1}`),
    rows: rows.map((row) => header.map((_, index) => row[index] ?? "")),
  };
};

/** A count of rows in words: "1 row", "1,200 rows". */
export const rowsLabel = (count: number) => `${formatCount(count)} ${pluralNoun(count, "row")}`;

/** The table a chosen file holds (see `parseCsv`). */
export const readCsvFile = async (file: File): Promise<CsvTable> => parseCsv(await file.text());
