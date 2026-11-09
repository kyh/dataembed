// Cells stay text the server parses by field type; only lists and JSON are read here, as an export
// writes them.
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { jsonValueSchema } from "@repo/contract/crm/value-schema";

import type { CsvTable } from "./parse-csv";

export type ColumnMapping = readonly (string | null)[];

export const importTargets = (attributes: readonly Attribute[]) =>
  attributes.filter((attribute) => attribute.writable.create);

/** A name as matching compares it: no case, accents, spaces or punctuation ("E-mail" is "email"). */
const comparable = (name: string) =>
  name
    .normalize("NFKD")
    .replaceAll(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, "");

/** By label, slug or column name; each field at most once. */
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

/** A blank cell is left out, so an update keeps the value and a new record gets its default. */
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
