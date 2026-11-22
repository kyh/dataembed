import type { Attribute } from "@repo/contract/field/field-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { jsonFromText } from "@repo/contract/value/value-text";

import { unguardFormula } from "@/lib/export-rows";

import type { CsvTable } from "./parse-csv";

export type ColumnMapping = readonly (string | null)[];

export const importTargets = (attributes: readonly Attribute[]) =>
  attributes.filter((attribute) => attribute.writable.create);

const comparable = (name: string) =>
  name
    .normalize("NFKD")
    .replaceAll(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, "");

/** By label, slug or column name; each field at most once. */
export const autoMapColumns = (headers: readonly string[], targets: readonly Attribute[]) => {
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

const isJsonColumn = (attribute: Pick<Attribute, "sourceType">) =>
  attribute.sourceType === "json" || attribute.sourceType === "jsonb";

/** A blank cell is left out, so an update keeps the value and a new record gets its default. */
export const cellValue = (attribute: Pick<Attribute, "isArray" | "sourceType">, cell: string) => {
  if (cell.trim() === "") {
    return;
  }

  const text = unguardFormula(cell);

  if (attribute.isArray) {
    const list = text.trimStart().startsWith("[") ? jsonFromText(text) : undefined;

    return Array.isArray(list)
      ? list
      : text
          .split(",")
          .map((item) => item.trim())
          .filter((item) => item !== "");
  }

  if (isJsonColumn(attribute)) {
    return jsonFromText(text) ?? text;
  }

  return text;
};

export const rowsOf = (
  table: CsvTable,
  mapping: ColumnMapping,
  attributes: readonly Attribute[],
) => {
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
