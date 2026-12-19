import type { FieldConfig, FieldType } from "@repo/contract/field/field-schema";
import { displayTypesOf, fieldTypeSchema } from "@repo/contract/field/field-schema";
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

const nextFieldConfig = (row: FieldRow, patch: UpdateFieldInput["config"] = {}) => {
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

const retypedFieldConfig = (
  row: FieldRow,
  type: FieldType,
  patch: UpdateFieldInput["config"] = {},
) => parseFieldConfig(definitionOf({ ...row, type }), mergeConfigPatch({}, patch));

/**
 * A field's config and type after an update: shown as another type of its column's family, its
 * config starts from that type's defaults. Neither changes when the update sets neither.
 */
export const shownField = (row: FieldRow, input: Pick<UpdateFieldInput, "config" | "type">) => {
  const current = fieldTypeSchema.parse(row.type);
  const type = input.type ?? current;

  if (!displayTypesOf(current).includes(type)) {
    throw badRequest(
      `${row.label} is ${current}: show it as ${displayTypesOf(current).join(" or ")}.`,
    );
  }

  if (type !== current) {
    return { config: retypedFieldConfig(row, type, input.config), type };
  }

  return input.config === undefined
    ? { config: undefined, type: undefined }
    : { config: nextFieldConfig(row, input.config), type: undefined };
};
