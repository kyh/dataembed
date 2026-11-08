/**
 * Which field each column of an imported CSV fills, and the rows it makes: values keyed by
 * attribute id, as `records.import` takes them. Cells stay text the server parses by field type
 * (numbers, checkboxes and dates too); only lists and JSON are read here, as an export writes them.
 */
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { jsonValueSchema } from "@repo/contract/crm/value-schema";

import type { CsvTable } from "./parse-csv";

/** For each column of the file, the attribute it fills, or null when it isn't imported. */
export type ColumnMapping = readonly (string | null)[];

/** The fields a column can fill: those a new record may be given (its key's among them). */
export const importTargets = (attributes: readonly Attribute[]) =>
  attributes.filter((attribute) => attribute.writable.create);

/** A name as matching compares it: no case, accents, spaces or punctuation ("E-mail" is "email"). */
const comparable = (name: string) =>
  name
    .normalize("NFKD")
    .replaceAll(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, "");

/** Each column to the field its header names (by label, slug or column), each field at most once. */
export const autoMapColumns = (
  headers: readonly string[],
  targets: readonly Attribute[],
): ColumnMapping => {
  const taken = new Set<string>();
  return headers.map((header) => {
    const name = comparable(header);
    const found = targets.find(
      (target) =>
        !taken.has(target.id) &&
        [target.label, target.slug, target.columnName].some(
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

// What an export writes before a cell a spreadsheet would run as a formula (`export-rows.ts`).
const GUARDED_FORMULA = /^'[=+\-@\t\r]/u;

const parsedJson = (text: string): JsonValue | undefined => {
  try {
    const parsed = jsonValueSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
};

const isJsonColumn = (attribute: Pick<Attribute, "sourceType">) =>
  attribute.sourceType === "json" || attribute.sourceType === "jsonb";

/**
 * A cell as the value its field is written with, or undefined for a blank cell (left out, so an
 * update keeps the value and a new record gets its default). A list is a JSON array or
 * comma-separated; a JSON column's cell is JSON when it parses.
 */
export const cellValue = (
  attribute: Pick<Attribute, "isArray" | "sourceType">,
  cell: string,
): JsonValue | undefined => {
  if (cell.trim() === "") {
    return undefined;
  }
  const text = GUARDED_FORMULA.test(cell) ? cell.slice(1) : cell;
  if (attribute.isArray) {
    const list = text.trimStart().startsWith("[") ? parsedJson(text) : undefined;
    return Array.isArray(list)
      ? list
      : text
          .split(",")
          .map((item) => item.trim())
          .filter((item) => item !== "");
  }
  if (isJsonColumn(attribute)) {
    return parsedJson(text) ?? text;
  }
  return text;
};

/** The file's rows as `records.import` takes them: each mapped, non-blank cell by attribute id. */
export const rowsOf = (
  table: CsvTable,
  mapping: ColumnMapping,
  attributes: readonly Attribute[],
): JsonObject[] => {
  const byId = new Map(attributes.map((attribute) => [attribute.id, attribute]));
  const columns = mapping.flatMap((attributeId, index) => {
    const attribute = attributeId === null ? undefined : byId.get(attributeId);
    return attribute ? [{ attribute, index }] : [];
  });
  return table.rows.map((row) => {
    const values: JsonObject = {};
    for (const { attribute, index } of columns) {
      const value = cellValue(attribute, row[index] ?? "");
      if (value !== undefined) {
        values[attribute.id] = value;
      }
    }
    return values;
  });
};
