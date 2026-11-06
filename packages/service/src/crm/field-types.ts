/**
 * Field types as the record service uses them: every type, built in or a plugin's, in one
 * registered form (`RegisteredFieldType`), resolved through the plugin registry
 * (`registeredFieldType`). A plugin declares a type in its manifest and binds its server half
 * (`api.fieldTypes.bind`); `toRegisteredFieldType` joins the two.
 *
 * A type decides where its values can live (`managedColumn`: the column type on managed objects,
 * or null for overlay-only types), which filter menu it gets, how `attribute.config` is
 * normalized, and how written values are validated.
 *
 * The core types are built here, from their table and `CORE_TYPE_META`, under the `core-fields`
 * plugin (`coreFieldTypes`), until that plugin declares and binds them itself.
 */
import type {
  AttributeConfig,
  CoreAttributeType,
  FilterVariant,
  SelectOption,
} from "@repo/contract/crm/attribute-schema";
import {
  attributeConfigSchema,
  CORE_ATTRIBUTE_TYPES,
  CORE_TYPE_META,
} from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { isCalendarDate, jsonObjectSchema, jsonValueSchema } from "@repo/contract/crm/value-schema";
import { isIsoTimestamp, isNumericText } from "@repo/contract/crm/value-text";
import type { IconName } from "@repo/contract/icon";
import { iconNameSchema } from "@repo/contract/icon";
import type { PluginTier } from "@repo/contract/plugin/type-id";
import { contributionId } from "@repo/contract/plugin/type-id";
import type {
  FieldTypeContribution,
  FieldTypeServerBinding,
} from "@repo/plugin-sdk/contributions/field-types";
import { z } from "zod";

import type { ManagedDdlType } from "@repo/contract/crm/field-type-schema";
import type { ConfigValue } from "./config-patch";
import { badRequest, badValue, firstIssueText, listSome, parseOrBadRequest } from "./errors";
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

/** The default config of a plugin type: `{ plugin }`, parsed with the declared schema. */
const pluginConfigOf = (label: string, schema: z.ZodObject | undefined) =>
  attributeConfigSchema.transform((config, ctx): AttributeConfig => {
    if (!schema) {
      return {};
    }
    const parsed = schema.safeParse(config.plugin ?? {});
    if (!parsed.success) {
      ctx.addIssue({
        code: "custom",
        message: `${label} settings: ${firstIssueText(parsed.error)}`,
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

// ─── value validators ───────────────────────────────────────────────────────

const TEXT_MAX = 10_000;
const LONG_TEXT_MAX = 200_000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const PHONE = /^\+?[\d\s().\-–]{3,40}(?:\s*(?:x|ext\.?)\s*\d{1,6})?$/iu;
/** An http(s) URL, or a bare host with an optional path (`acme.com`, `acme.com/pricing`). */
const URL_OR_DOMAIN = /^(?:https?:\/\/)?[^\s/?#@]+\.[^\s/?#@]+(?:[/?#]\S*)?$/iu;
const DEFAULT_RATING_MAX = 5;
/** The currency a currency attribute has unless its config names one. */
export const DEFAULT_CURRENCY = "USD";

/**
 * A number, or numeric text (kept as text unless it round-trips exactly, so no digit is lost).
 * `expected` says what to enter instead, with an example.
 */
const numberValue = (expected: string) =>
  z.union(
    [
      z.number(),
      z
        .string()
        .trim()
        .refine(isNumericText, expected)
        .transform((text) => (String(Number(text)) === text ? Number(text) : text)),
    ],
    { error: expected },
  );

const NUMBER_EXPECTED = "enter a number like 12000 or 0.5";
const AMOUNT_EXPECTED = "enter an amount like 12000 or 99.95, without a currency sign";

const ratingValue = (config: AttributeConfig) =>
  z
    .union([
      z.number(),
      z
        .string()
        .trim()
        .regex(/^\d{1,2}$/u, "Enter a whole number")
        .transform(Number),
    ])
    .pipe(
      z
        .number()
        .int("Enter a whole number")
        .min(1)
        .max(config.max ?? DEFAULT_RATING_MAX),
    );

const booleanValue = z.union([
  z.boolean(),
  z.stringbool({ case: "sensitive", falsy: ["false"], truthy: ["true"] }),
]);

const optionValues = (config: AttributeConfig) =>
  new Set((config.options ?? []).map((option) => option.value));

const OPTIONS_LISTED = 10;

/** An option as agents see it: `value (Label)`, or the value alone when it is its own label. */
export const optionText = (option: SelectOption) =>
  option.label === option.value ? option.value : `${option.value} (${option.label})`;

/** The accepted values, for messages ("lead (Lead), qualified (Qualified), and 12 more"). */
export const optionList = (config: AttributeConfig) =>
  listSome((config.options ?? []).map(optionText), OPTIONS_LISTED);

const OPTION_VALUE_MAX = 200;

/** Whether `value` is an allowed option. With no options defined, any value is (free-form). */
const isOption = (values: ReadonlySet<string>, value: string) =>
  values.size === 0 || values.has(value);

const selectValue = (config: AttributeConfig) => {
  const values = optionValues(config);
  const expected = values.size > 0 ? `Pick one of: ${optionList(config)}` : "Enter a value";
  return z
    .string({ error: expected })
    .min(1, expected)
    .max(OPTION_VALUE_MAX)
    .refine((value) => isOption(values, value), expected);
};

const multiSelectValue = (config: AttributeConfig) => {
  const values = optionValues(config);
  const expected =
    values.size > 0 ? `Pick any of: ${optionList(config)}` : "Enter a list of values";
  return z
    .array(z.string({ error: expected }).min(1, expected).max(OPTION_VALUE_MAX), {
      error: expected,
    })
    .max(200)
    .refine((items) => items.every((item) => isOption(values, item)), expected)
    .transform((items) => [...new Set(items)]);
};

// ─── config normalizers ─────────────────────────────────────────────────────

const distinctValues = (options: readonly SelectOption[]) =>
  new Set(options.map((option) => option.value)).size === options.length;

/** A select's options: kept in order, each value once. */
const optionsConfig = attributeConfigSchema
  .refine((config) => distinctValues(config.options ?? []), "Each option needs a distinct value.")
  .transform((config): AttributeConfig => ({ options: config.options ?? [] }));

/** A type that takes no config: anything given is dropped. */
const noConfig = attributeConfigSchema.transform((): AttributeConfig => ({}));

const CONFIG_BY_TYPE: Partial<Record<CoreAttributeType, z.ZodType<AttributeConfig>>> = {
  currency: attributeConfigSchema.transform((config): AttributeConfig => ({
    currency: config.currency ?? DEFAULT_CURRENCY,
  })),
  multi_select: optionsConfig,
  rating: attributeConfigSchema.transform((config): AttributeConfig => ({
    max: config.max ?? DEFAULT_RATING_MAX,
  })),
  record_reference: attributeConfigSchema.transform((config, ctx): AttributeConfig => {
    if (!config.reference) {
      ctx.addIssue({
        code: "custom",
        message: "A reference needs a target object (config.reference.targetObjectId).",
      });
      return z.NEVER;
    }
    return { reference: config.reference };
  }),
  select: optionsConfig,
};

// ─── core types ─────────────────────────────────────────────────────────────

/** What a core type adds to its `CORE_TYPE_META` (its name, icon and filter variant). */
interface CoreTypeSpec {
  managedColumn: ManagedDdlType;
  valueSchema: (config: AttributeConfig) => z.ZodType<JsonValue>;
}

const CORE_TYPES: Record<CoreAttributeType, CoreTypeSpec> = {
  checkbox: {
    managedColumn: "boolean",
    valueSchema: () => booleanValue,
  },
  currency: {
    managedColumn: "numeric",
    valueSchema: () => numberValue(AMOUNT_EXPECTED),
  },
  date: {
    managedColumn: "date",
    valueSchema: () => z.string().trim().refine(isCalendarDate, "Use a date like 2025-01-31"),
  },
  email: {
    managedColumn: "text",
    valueSchema: () => z.string().trim().max(320).regex(EMAIL, "Enter a valid email address"),
  },
  json: {
    managedColumn: "jsonb",
    valueSchema: () => jsonValueSchema,
  },
  long_text: {
    managedColumn: "text",
    valueSchema: () => z.string().max(LONG_TEXT_MAX),
  },
  multi_select: {
    managedColumn: "text[]",
    valueSchema: multiSelectValue,
  },
  number: {
    managedColumn: "numeric",
    valueSchema: () => numberValue(NUMBER_EXPECTED),
  },
  phone: {
    managedColumn: "text",
    valueSchema: () => z.string().trim().max(50).regex(PHONE, "Enter a valid phone number"),
  },
  rating: {
    managedColumn: "smallint",
    valueSchema: ratingValue,
  },
  record_reference: {
    managedColumn: "uuid",
    valueSchema: () => z.union([z.string().trim().min(1).max(1000), z.number()]),
  },
  select: {
    managedColumn: "text",
    valueSchema: selectValue,
  },
  text: {
    managedColumn: "text",
    valueSchema: () => z.string().max(TEXT_MAX),
  },
  timestamp: {
    managedColumn: "timestamptz",
    valueSchema: () =>
      z.string().trim().refine(isIsoTimestamp, "Use an ISO date-time like 2025-01-31T09:30:00Z"),
  },
  url: {
    managedColumn: "text",
    valueSchema: () =>
      z.string().trim().max(2000).regex(URL_OR_DOMAIN, "Enter a URL or domain like acme.com"),
  },
};

/** Text types keep a written "": it is a value, not a clear. */
const BLANK_IS_VALUE: ReadonlySet<CoreAttributeType> = new Set(["long_text", "text"]);
/** Imported from databases (jsonb), never offered when a person adds a field. */
const NOT_OFFERED: ReadonlySet<CoreAttributeType> = new Set(["json"]);
/** Records never sort by these, even as a live column (O18). */
const NOT_SORTABLE: ReadonlySet<CoreAttributeType> = new Set(["json", "record_reference"]);
/** Values that need a column and its foreign key: never stored in dataembed. */
const COLUMN_ONLY: ReadonlySet<CoreAttributeType> = new Set(["record_reference"]);

/** The plugin that owns the core types. */
export const CORE_FIELDS_PLUGIN_ID = "core-fields";

/** A core type's declaration, as the core-fields manifest will hold it. */
const coreDeclaration = (type: CoreAttributeType): FieldTypeContribution => {
  const meta = CORE_TYPE_META[type];
  const column = CORE_TYPES[type].managedColumn;
  return {
    description: meta.description,
    filterVariant: meta.filterVariant,
    icon: iconNameSchema.parse(meta.icon),
    id: type,
    label: meta.label,
    offered: !NOT_OFFERED.has(type),
    sortable: !NOT_SORTABLE.has(type),
    storage: COLUMN_ONLY.has(type) ? { column, only: true } : { column },
  };
};

/** Every core type, registered under its plugin (core-fields). */
export const coreFieldTypes = (plugin: FieldTypePlugin): RegisteredFieldType[] =>
  CORE_ATTRIBUTE_TYPES.map((type) =>
    toRegisteredFieldType(plugin, coreDeclaration(type), {
      blankIsValue: BLANK_IS_VALUE.has(type) ? true : undefined,
      config: CONFIG_BY_TYPE[type] ?? noConfig,
      value: CORE_TYPES[type].valueSchema,
    }),
  );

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
