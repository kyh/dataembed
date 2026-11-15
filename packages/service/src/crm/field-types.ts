import type {
  FieldTypeDeclaration,
  FieldTypeServerBinding,
} from "@repo/bundled-plugins/field-types";
import { FIELD_TYPES, SERVER_BINDINGS } from "@repo/bundled-plugins/field-types";
import type { AttributeConfig, FilterVariant } from "@repo/contract/crm/attribute-schema";
import { attributeConfigSchema, CORE_ATTRIBUTE_TYPES } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { jsonValueSchema } from "@repo/contract/crm/value-schema";
import { valueRefusalText } from "@repo/contract/crm/value-text";
import type { IconName } from "@repo/contract/icon";
import type { z } from "zod";

import type { DdlColumnType } from "@repo/contract/crm/field-type-schema";
import type { ConfigValue } from "./config-patch";
import { badRequest, badValue, firstIssueText, parseOrBadRequest } from "./errors";
import { findUnstorableText } from "./storable-text";

export interface RegisteredFieldType {
  /** A written "" is a value (text types), not a clear. */
  blankIsValue: boolean;
  config: z.ZodType<AttributeConfig>;
  description: string;
  filterVariant: FilterVariant;
  icon: IconName;
  label: string;
  ddlColumn: DdlColumnType;
  /** Offered when a person adds a field (json is import-only). */
  offered: boolean;
  sortable: boolean;
  type: string;
  value: (config: AttributeConfig) => z.ZodType<JsonValue>;
}

const noConfig = attributeConfigSchema.transform((): AttributeConfig => ({}));

const anyValue = () => jsonValueSchema;

const FIELD_TYPE_OF = new Map(
  CORE_ATTRIBUTE_TYPES.map((type): [string, RegisteredFieldType] => {
    const declaration: FieldTypeDeclaration = FIELD_TYPES[type];
    const binding: FieldTypeServerBinding = SERVER_BINDINGS[type];
    return [
      type,
      {
        blankIsValue: binding.blankIsValue === true,
        config: binding.config ?? noConfig,
        ddlColumn: declaration.storage.column,
        description: declaration.description,
        filterVariant: declaration.filterVariant,
        icon: declaration.icon,
        label: declaration.label,
        offered: declaration.offered ?? true,
        sortable: declaration.sortable ?? true,
        type,
        value: binding.value ?? anyValue,
      },
    ];
  }),
);

/** Null for a type a stored field names that this build doesn't have. */
export const registeredFieldType = (type: string) => FIELD_TYPE_OF.get(type) ?? null;

/** Its AI fill prompt (`ai`) is every type's, so no type's rules drop it. */
export const parseAttributeConfig = (
  definition: RegisteredFieldType,
  config: ConfigValue,
): AttributeConfig => {
  const parsed = parseOrBadRequest(attributeConfigSchema, config, "config");
  const normalized = definition.config.safeParse(parsed);
  if (!normalized.success) {
    throw badRequest(firstIssueText(normalized.error));
  }
  return parsed.ai ? { ...normalized.data, ai: parsed.ai } : normalized.data;
};

interface ValueTarget {
  config: AttributeConfig;
  id: string;
  isNullable: boolean;
  label: string;
}

/** `""` clears non-text fields: the grid sends it when a cell is emptied. */
export const parseFieldValue = (
  definition: RegisteredFieldType,
  target: ValueTarget,
  value: JsonValue,
): JsonValue => {
  const cleared = value === null || (value === "" && !definition.blankIsValue);
  if (cleared) {
    if (!target.isNullable) {
      throw badValue(target, `${target.label} is required.`);
    }
    return null;
  }
  const parsed = definition.value(target.config).safeParse(value);
  if (!parsed.success) {
    throw badValue(target, valueRefusalText(target.label, parsed.error.issues[0]?.message));
  }
  // Checked for every type, so a value our database can't store fails here, before anything is
  // written, instead of half-way through.
  const problem = findUnstorableText(parsed.data);
  if (problem === "nul") {
    throw badValue(target, valueRefusalText(target.label, "text can't contain a NUL character."));
  }
  if (problem === "malformed") {
    throw badValue(target, valueRefusalText(target.label, "text contains an invalid character."));
  }
  return parsed.data;
};
