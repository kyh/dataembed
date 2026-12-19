import type { FieldConfig, FieldType } from "@repo/contract/field/field-schema";
import type { UpdateFieldInput } from "@repo/contract/object/object-schema";

import { badRequest } from "../errors.ts";
import { mergeConfigPatch } from "../layer/config-patch.ts";
import { bindColumn } from "../postgres/type-map.ts";
import type { FieldRow } from "./field-dto.ts";
import { definitionOf, parseFieldConfig } from "./field-types.ts";

const optionValues = (config: FieldConfig) =>
  (config.options ?? [])
    .map((option) => option.value)
    .toSorted()
    .join("\u0000");

const optionsFromDatabase = (row: FieldRow) =>
  row.type === "select" ||
  bindColumn({
    isArray: row.isArray,
    name: row.sourceColumn,
    sourceType: row.sourceType,
  }).kind === "enum";

export const nextFieldConfig = (row: FieldRow, patch: UpdateFieldInput["config"] = {}) => {
  const definition = definitionOf(row);

  if (!optionsFromDatabase(row)) {
    return parseFieldConfig(definition, mergeConfigPatch(row.config, patch));
  }

  const options = patch.options ?? row.config.options ?? [];

  if (optionValues({ options }) !== optionValues(row.config)) {
    throw badRequest(
      "This column's options come from the database: rename or recolor them, but keep the same values.",
    );
  }

  const parsed = parseFieldConfig(
    definition,
    mergeConfigPatch({ ...row.config, options: undefined }, { ...patch, options: undefined }),
  );

  return { ...parsed, options };
};

/**
 * A field's config once shown as another type of its column's family: the patch over that type's
 * defaults. A column that isn't an enum has no options of the database's to keep.
 */
export const retypedFieldConfig = (
  row: FieldRow,
  type: FieldType,
  patch: UpdateFieldInput["config"] = {},
) => parseFieldConfig(definitionOf({ ...row, type }), mergeConfigPatch({}, patch));
