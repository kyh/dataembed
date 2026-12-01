import type { Field } from "@repo/contract/field/field-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { jsonFromText } from "@repo/contract/value/value-text";

import { unguardFormula } from "#/lib/export-rows.ts";

import type { CsvTable } from "./parse-csv.ts";

export type ColumnMapping = readonly (string | null)[];

export const importTargets = (fields: readonly Field[]) =>
  fields.filter((field) => field.writable.create);

const comparable = (name: string) =>
  name
    .normalize("NFKD")
    .replaceAll(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, "");

/** By label, slug or column name; each field at most once. */
export const autoMapColumns = (headers: readonly string[], targets: readonly Field[]) => {
  const taken = new Set<string>();

  return headers.map((header) => {
    const name = comparable(header);

    const found = targets.find(
      (target) =>
        !taken.has(target.id) &&
        [target.label, target.slug, target.sourceColumn].some(
          (candidate) => comparable(candidate) === name,
        ),
    );

    if (!found) {
      return null;
    }

    taken.add(found.id);

    return found.id;
  });
};

const isJsonColumn = (field: Pick<Field, "sourceType">) =>
  field.sourceType === "json" || field.sourceType === "jsonb";

const filledCellValue = (field: Pick<Field, "isArray" | "sourceType">, cell: string) => {
  const text = unguardFormula(cell);

  if (field.isArray) {
    const list = text.trimStart().startsWith("[") ? jsonFromText(text) : undefined;

    return Array.isArray(list)
      ? list
      : text
          .split(",")
          .map((item) => item.trim())
          .filter((item) => item !== "");
  }

  if (isJsonColumn(field)) {
    return jsonFromText(text) ?? text;
  }

  return text;
};

/** A blank cell is left out, so an update keeps the value and a new record gets its default. */
export const cellValue = (field: Pick<Field, "isArray" | "sourceType">, cell: string) =>
  cell.trim() === "" ? undefined : filledCellValue(field, cell);

export const rowsOf = (table: CsvTable, mapping: ColumnMapping, fields: readonly Field[]) => {
  const byId = new Map(fields.map((field) => [field.id, field]));

  const columns = mapping.flatMap((fieldId, index) => {
    const field = fieldId === null ? undefined : byId.get(fieldId);

    return field ? [{ field, index }] : [];
  });

  return table.rows.map((row) => {
    const values: JsonObject = {};

    for (const { field, index } of columns) {
      const value = cellValue(field, row[index] ?? "");

      if (value !== undefined) {
        values[field.id] = value;
      }
    }

    return values;
  });
};
