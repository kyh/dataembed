/**
 * Field types as the record service uses them: every type, the core ones (the `core-fields`
 * plugin's) and other plugins' alike, in one registered form (`RegisteredFieldType`), resolved
 * through the plugin registry (`registeredFieldType`). A plugin declares a type in its manifest
 * and binds its server half (`api.fieldTypes.bind`); `toRegisteredFieldType` joins the two.
 *
 * A type decides where its values can live (`managedColumn`: the column type on managed objects,
 * or null for overlay-only types), which filter menu it gets, whether records sort by it, how
 * `attribute.config` is normalized, and how written values are validated.
 */
import type { AttributeConfig, FilterVariant } from "@repo/contract/crm/attribute-schema";
import { attributeConfigSchema } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema, jsonValueSchema } from "@repo/contract/crm/value-schema";
import type { IconName } from "@repo/contract/icon";
import type { PluginTier } from "@repo/contract/plugin/type-id";
import { contributionId } from "@repo/contract/plugin/type-id";
import type {
  FieldTypeContribution,
  FieldTypeServerBinding,
} from "@repo/plugin-sdk/contributions/field-types";
import { z } from "zod";

import type { ManagedDdlType } from "@repo/contract/crm/field-type-schema";
import type { ConfigValue } from "./config-patch";
import { badRequest, badValue, firstIssueText, parseOrBadRequest } from "./errors";
import { findUnstorableText } from "./storable-text";

export interface RegisteredFieldType {
  /** A written "" is a value (text types), not a clear. */
  blankIsValue: boolean;
  /** An action of its plugin that computes one cell (the grid's "run cell"); null for none. */
  cellAction: string | null;
  /** Its values need a column (and its foreign key): never stored in dataembed. */
  columnOnly: boolean;
  /** Normalizes `attribute.config` once the contract's shape parsed it (defaults, refusals). */
  config: z.ZodType<AttributeConfig>;
  /** Its plugin is core: always available. */
  core: boolean;
  description: string;
  filterVariant: FilterVariant;
  icon: IconName;
  label: string;
  /** Column type on managed objects; null for types that are always stored in dataembed. */
  managedColumn: ManagedDdlType | null;
  /** Offered when a person adds a field (json is import-only). */
  offered: boolean;
  /** Validates `config.plugin` for plugin types: plugins_list's config JSON Schema source. */
  pluginConfig: z.ZodObject | null;
  pluginId: string;
  /** Its plugin's name, for messages ("Turn on the AI fields plugin…"). */
  pluginName: string;
  /** Records sort by it when its values are a live column. */
  sortable: boolean;
  /** Full id: a core type (`text`) or `<pluginId>/<type>`. */
  type: string;
  /** Validator for a written, non-null value; its output is what gets stored. */
  value: (config: AttributeConfig) => z.ZodType<JsonValue>;
}

/** What a type's plugin is, as its registered form needs it. */
interface FieldTypePlugin {
  id: string;
  name: string;
  tier: PluginTier;
}

/**
 * The default config of a plugin type: `{ plugin }`, parsed with the declared schema. A refusal
 * is the schema's own message, in the words the plugin wrote for people ("AI settings: Write a
 * prompt.").
 */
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

/** A declared field type joined with its server binding. */
export const toRegisteredFieldType = (
  plugin: FieldTypePlugin,
  declaration: FieldTypeContribution,
  binding: FieldTypeServerBinding,
): RegisteredFieldType => {
  const { storage } = declaration;
  return {
    blankIsValue: binding.blankIsValue === true,
    cellAction: declaration.cellAction ?? null,
    columnOnly: storage !== "overlay" && storage.only === true,
    config: binding.config ?? pluginConfigOf(declaration.label, declaration.config),
    core: plugin.tier === "core",
    description: declaration.description,
    filterVariant: declaration.filterVariant,
    icon: declaration.icon,
    label: declaration.label,
    managedColumn: storage === "overlay" ? null : storage.column,
    offered: declaration.offered ?? true,
    pluginConfig: declaration.config ?? null,
    pluginId: plugin.id,
    pluginName: plugin.name,
    sortable: declaration.sortable ?? true,
    type: contributionId(plugin, "fieldTypes", declaration.id),
    value: binding.value ?? anyValue,
  };
};

/**
 * Normalizes a full config object (contract shape first, then the type's own rules); BAD_REQUEST
 * naming what is wrong.
 */
export const parseAttributeConfig = (
  definition: RegisteredFieldType,
  config: ConfigValue,
): AttributeConfig => {
  const normalized = definition.config.safeParse(
    parseOrBadRequest(attributeConfigSchema, config, "config"),
  );
  if (!normalized.success) {
    throw badRequest(firstIssueText(normalized.error));
  }
  return normalized.data;
};

/**
 * What a value is validated against: the attribute's type, config and nullability, and its id and
 * label, which a refusal names.
 */
interface ValueTarget {
  config: AttributeConfig;
  id: string;
  isNullable: boolean;
  label: string;
}

/**
 * Validates one written value for an attribute and returns what to store. `""` clears non-text
 * fields (the grid sends it when a cell is emptied). Throws BAD_REQUEST naming the attribute
 * (`badValue`).
 */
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
    throw badValue(
      target,
      `${target.label}: ${parsed.error.issues[0]?.message ?? "Invalid value"}`,
    );
  }
  // Checked for every type, so a value our database can't store fails here, before anything is
  // written, instead of half-way through.
  const problem = findUnstorableText(parsed.data);
  if (problem === "nul") {
    throw badValue(target, `${target.label}: text can't contain a NUL character.`);
  }
  if (problem === "malformed") {
    throw badValue(target, `${target.label}: text contains an invalid character.`);
  }
  return parsed.data;
};
