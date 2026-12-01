import type {
  FieldTypeDeclaration,
  FieldTypeServerBinding,
} from "@repo/bundled-plugins/field-types";
import { FIELD_TYPES, SERVER_BINDINGS } from "@repo/bundled-plugins/field-types";
import type { FieldConfig, FilterVariant } from "@repo/contract/field/field-schema";
import { CORE_FIELD_TYPES, fieldConfigSchema } from "@repo/contract/field/field-schema";
import type { DdlColumnType } from "@repo/contract/schema/ddl-column-type";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { valueRefusalText } from "@repo/contract/value/value-text";
import type { z } from "zod";

import { badRequest, badValue, firstIssueText, parseOrBadRequest } from "../errors.ts";
import type { ConfigValue } from "../layer/config-patch.ts";
import { findUnstorableText } from "../record/storable-text.ts";

export interface RegisteredFieldType {
  /** A written "" is a value (text types), not a clear. */
  blankIsValue: boolean;
  config: z.ZodType<FieldConfig>;
  filterVariant: FilterVariant;
  label: string;
  ddlColumn: DdlColumnType;
  /** Offered when a person adds a field (json is import-only). */
  offered: boolean;
  sortable: boolean;
  type: string;
  value: (config: FieldConfig) => z.ZodType<JsonValue>;
}

const noConfig = fieldConfigSchema.transform(() => ({}));

const FIELD_TYPE_OF = new Map<string, RegisteredFieldType>(
  CORE_FIELD_TYPES.map((type) => {
    const declaration: FieldTypeDeclaration = FIELD_TYPES[type];
    const binding: FieldTypeServerBinding = SERVER_BINDINGS[type];

    return [
      type,
      {
        blankIsValue: binding.blankIsValue === true,
        config: binding.config ?? noConfig,
        ddlColumn: declaration.storage.column,
        filterVariant: declaration.filterVariant,
        label: declaration.label,
        offered: declaration.offered ?? true,
        sortable: declaration.sortable ?? true,
        type,
        value: binding.value,
      },
    ];
  }),
);

/** Null for a type a stored field names that this build doesn't have. */
export const registeredFieldType = (type: string) => FIELD_TYPE_OF.get(type) ?? null;

/** Its AI fill prompt (`ai`) is every type's, so no type's rules drop it. */
export const parseFieldConfig = (definition: RegisteredFieldType, config: ConfigValue) => {
  const parsed = parseOrBadRequest(fieldConfigSchema, config, "config");
  const normalized = definition.config.safeParse(parsed);

  if (!normalized.success) {
    throw badRequest(firstIssueText(normalized.error));
  }

  return parsed.ai ? { ...normalized.data, ai: parsed.ai } : normalized.data;
};

interface ValueTarget {
  config: FieldConfig;
  id: string;
  nullable: boolean;
  label: string;
}

/** `""` clears non-text fields: the grid sends it when a cell is emptied. */
export const parseFieldValue = (
  definition: RegisteredFieldType,
  target: ValueTarget,
  value: JsonValue,
) => {
  const cleared = value === null || (value === "" && !definition.blankIsValue);

  if (cleared) {
    if (!target.nullable) {
      throw badValue(target, `${target.label} is required.`);
    }

    return null;
  }

  const parsed = definition.value(target.config).safeParse(value);

  if (!parsed.success) {
    throw badValue(target, valueRefusalText(target.label, parsed.error.issues[0]?.message));
  }

  const problem = findUnstorableText(parsed.data);

  if (problem === "nul") {
    throw badValue(target, valueRefusalText(target.label, "text can't contain a NUL character."));
  }

  if (problem === "malformed") {
    throw badValue(target, valueRefusalText(target.label, "text contains an invalid character."));
  }

  return parsed.data;
};
