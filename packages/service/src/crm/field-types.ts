// Core and plugin field types alike, in one registered form resolved through the plugin registry.
import type { AttributeConfig, FilterVariant } from "@repo/contract/crm/attribute-schema";
import { attributeConfigSchema } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema, jsonValueSchema } from "@repo/contract/crm/value-schema";
import { valueRefusalText } from "@repo/contract/crm/value-text";
import type { IconName } from "@repo/contract/icon";
import type { PluginTier } from "@repo/contract/plugin/type-id";
import { contributionId } from "@repo/contract/plugin/type-id";
import type {
  FieldTypeContribution,
  FieldTypeServerBinding,
} from "@repo/plugin-sdk/contributions/field-types";
import { z } from "zod";

import type { DdlColumnType } from "@repo/contract/crm/field-type-schema";
import type { ConfigValue } from "./config-patch";
import { badRequest, badValue, firstIssueText, parseOrBadRequest } from "./errors";
import { findUnstorableText } from "./storable-text";

export interface RegisteredFieldType {
  /** A written "" is a value (text types), not a clear. */
  blankIsValue: boolean;
  config: z.ZodType<AttributeConfig>;
  core: boolean;
  description: string;
  filterVariant: FilterVariant;
  icon: IconName;
  label: string;
  ddlColumn: DdlColumnType;
  /** Offered when a person adds a field (json is import-only). */
  offered: boolean;
  /** Validates `config.plugin` for plugin types: plugins_list's config JSON Schema source. */
  pluginConfig: z.ZodObject | null;
  pluginId: string;
  pluginName: string;
  sortable: boolean;
  type: string;
  value: (config: AttributeConfig) => z.ZodType<JsonValue>;
}

interface FieldTypePlugin {
  id: string;
  name: string;
  tier: PluginTier;
}

const pluginConfigOf = (label: string, schema: z.ZodObject | undefined) =>
  attributeConfigSchema.transform((config, ctx): AttributeConfig => {
    if (!schema) {
      return {};
    }
    const parsed = schema.safeParse(config.plugin ?? {});
    if (!parsed.success) {
      ctx.addIssue({
        code: "custom",
        message: `${label} settings: ${parsed.error.issues[0]?.message ?? "invalid"}`,
      });
      return z.NEVER;
    }
    // A config schema describes JSON (it converts to JSON Schema), so what it parses to is JSON.
    return { plugin: jsonObjectSchema.parse(parsed.data) };
  });

const anyValue = () => jsonValueSchema;

export const toRegisteredFieldType = (
  plugin: FieldTypePlugin,
  declaration: FieldTypeContribution,
  binding: FieldTypeServerBinding,
): RegisteredFieldType => {
  const { storage } = declaration;
  return {
    blankIsValue: binding.blankIsValue === true,
    config: binding.config ?? pluginConfigOf(declaration.label, declaration.config),
    core: plugin.tier === "core",
    ddlColumn: storage.column,
    description: declaration.description,
    filterVariant: declaration.filterVariant,
    icon: declaration.icon,
    label: declaration.label,
    offered: declaration.offered ?? true,
    pluginConfig: declaration.config ?? null,
    pluginId: plugin.id,
    pluginName: plugin.name,
    sortable: declaration.sortable ?? true,
    type: contributionId(plugin, "fieldTypes", declaration.id),
    value: binding.value ?? anyValue,
  };
};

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
