/**
 * The field-type registry. Core types register here through `registerFieldType` — the same
 * function the plugin runtime calls for `api.fieldTypes.register` — so every type, built in or
 * not, is described, configured and validated one way.
 *
 * A type decides where its values can live (`managedColumn`: the column type on managed objects,
 * or null for overlay-only types), which filter menu it gets, how `attribute.config` is
 * normalized, and how written values are validated.
 */
import type {
  AttributeConfig,
  CoreAttributeType,
  FilterVariant,
  SelectOption,
} from "@repo/contract/crm/attribute-schema";
import {
  attributeConfigSchema,
  CORE_FILTER_VARIANT,
  isCoreAttributeType,
} from "@repo/contract/crm/attribute-schema";
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { jsonValueSchema } from "@repo/contract/crm/value-schema";
import { z } from "zod";

import type { ManagedDdlType } from "../datasource/adapter";
import { isIsoDate, isIsoTimestamp, isNumericText } from "../datasource/postgres/normalize";
import { badRequest } from "./errors";

export interface FieldTypeDefinition {
  /** Action that computes one cell (plugin types), the grid's "run cell". */
  cellAction: string | null;
  description: string;
  filterVariant: FilterVariant;
  icon: string;
  label: string;
  /** Column type on managed objects; null for types that are always overlay-stored. */
  managedColumn: ManagedDdlType | null;
  /** Normalizes `attribute.config` (defaults applied, foreign parts dropped); throws BAD_REQUEST. */
  parseConfig: (config: AttributeConfig) => AttributeConfig;
  /** Validates `config.plugin` for plugin types (also the source of its JSON Schema). */
  pluginConfig: z.ZodType<JsonObject> | null;
  /** The owning plugin, or null for core types. */
  pluginId: string | null;
  /** Full type id: a core type or `<pluginId>/<type>`. */
  type: string;
  /** Validator for a written, non-null value; its output is what gets stored. */
  valueSchema: (config: AttributeConfig) => z.ZodType<JsonValue>;
}

const registry = new Map<string, FieldTypeDefinition>();

/** Registers a type. Ids are unique: a second registration of one id throws. */
export const registerFieldType = (definition: FieldTypeDefinition) => {
  if (registry.has(definition.type)) {
    throw new Error(`Field type "${definition.type}" is already registered.`);
  }
  registry.set(definition.type, definition);
};

/**
 * Removes every type `pluginId` registered, so its server entry can register them again: the
 * plugin registry calls it before loading a plugin, which keeps a re-evaluated registry module
 * (Next's dev server does that) from colliding with the types its previous evaluation left here.
 * Types of core and of other plugins stay, so their ids still can't be claimed twice.
 */
export const unregisterPluginFieldTypes = (pluginId: string) => {
  for (const [type, definition] of registry) {
    if (definition.pluginId === pluginId) {
      registry.delete(type);
    }
  }
};

/**
 * The registered definition of a type. Plugin types are only present once the plugin registry
 * has loaded — resolve through `plugins/registry` (`resolveFieldType`) outside this module.
 */
export const getRegisteredFieldType = (type: string) => registry.get(type) ?? null;

export const listRegisteredFieldTypes = () => [...registry.values()];

// ─── value validators ───────────────────────────────────────────────────────

const TEXT_MAX = 10_000;
const LONG_TEXT_MAX = 200_000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const PHONE = /^\+?[\d\s().\-–]{3,40}(?:\s*(?:x|ext\.?)\s*\d{1,6})?$/iu;
/** An http(s) URL, or a bare host with an optional path (`acme.com`, `acme.com/pricing`). */
const URL_OR_DOMAIN = /^(?:https?:\/\/)?[^\s/?#@]+\.[^\s/?#@]+(?:[/?#]\S*)?$/iu;
const DEFAULT_RATING_MAX = 5;
const DEFAULT_CURRENCY = "USD";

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
  z.enum(["true", "false"]).transform((text) => text === "true"),
]);

const optionValues = (config: AttributeConfig) =>
  new Set((config.options ?? []).map((option) => option.value));

const OPTIONS_LISTED = 10;

/**
 * The accepted values, as describe_workspace lists them: `value (Label)`, or the value alone
 * when it is its own label ("lead (Lead), qualified (Qualified), …").
 */
const optionList = (config: AttributeConfig) => {
  const options = config.options ?? [];
  const listed = options
    .slice(0, OPTIONS_LISTED)
    .map((option) =>
      option.label === option.value ? option.value : `${option.value} (${option.label})`,
    );
  return `${listed.join(", ")}${options.length > OPTIONS_LISTED ? ", …" : ""}`;
};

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

const assertUniqueOptions = (options: readonly SelectOption[]) => {
  const values = options.map((option) => option.value);
  if (new Set(values).size !== values.length) {
    throw badRequest("Each option needs a distinct value.");
  }
  return [...options];
};

const noConfig = (): AttributeConfig => ({});

const CONFIG_BY_TYPE: Partial<
  Record<CoreAttributeType, (config: AttributeConfig) => AttributeConfig>
> = {
  currency: (config) => ({ currency: config.currency ?? DEFAULT_CURRENCY }),
  multi_select: (config) => ({ options: assertUniqueOptions(config.options ?? []) }),
  rating: (config) => ({ max: config.max ?? DEFAULT_RATING_MAX }),
  record_reference: (config) => {
    if (!config.reference) {
      throw badRequest("A reference needs a target object (config.reference.targetObjectId).");
    }
    return { reference: config.reference };
  },
  select: (config) => ({ options: assertUniqueOptions(config.options ?? []) }),
};

// ─── core types ─────────────────────────────────────────────────────────────

interface CoreTypeSpec {
  description: string;
  icon: string;
  label: string;
  managedColumn: ManagedDdlType;
  valueSchema: (config: AttributeConfig) => z.ZodType<JsonValue>;
}

const CORE_TYPES: Record<CoreAttributeType, CoreTypeSpec> = {
  checkbox: {
    description: "Yes or no.",
    icon: "square-check",
    label: "Checkbox",
    managedColumn: "boolean",
    valueSchema: () => booleanValue,
  },
  currency: {
    description: "An amount of money in one currency.",
    icon: "circle-dollar-sign",
    label: "Currency",
    managedColumn: "numeric",
    valueSchema: () => numberValue(AMOUNT_EXPECTED),
  },
  date: {
    description: "A calendar day.",
    icon: "calendar",
    label: "Date",
    managedColumn: "date",
    valueSchema: () => z.string().trim().refine(isIsoDate, "Use a date like 2025-01-31"),
  },
  email: {
    description: "An email address.",
    icon: "mail",
    label: "Email",
    managedColumn: "text",
    valueSchema: () => z.string().trim().max(320).regex(EMAIL, "Enter a valid email address"),
  },
  json: {
    description: "Structured JSON.",
    icon: "braces",
    label: "JSON",
    managedColumn: "jsonb",
    valueSchema: () => jsonValueSchema,
  },
  long_text: {
    description: "Paragraphs of text.",
    icon: "align-left",
    label: "Long text",
    managedColumn: "text",
    valueSchema: () => z.string().max(LONG_TEXT_MAX),
  },
  multi_select: {
    description: "Any number of options from a list.",
    icon: "list-checks",
    label: "Multi-select",
    managedColumn: "text[]",
    valueSchema: multiSelectValue,
  },
  number: {
    description: "A number.",
    icon: "hash",
    label: "Number",
    managedColumn: "numeric",
    valueSchema: () => numberValue(NUMBER_EXPECTED),
  },
  phone: {
    description: "A phone number.",
    icon: "phone",
    label: "Phone",
    managedColumn: "text",
    valueSchema: () => z.string().trim().max(50).regex(PHONE, "Enter a valid phone number"),
  },
  rating: {
    description: "A score from 1 to a maximum (5 by default).",
    icon: "star",
    label: "Rating",
    managedColumn: "smallint",
    valueSchema: ratingValue,
  },
  record_reference: {
    description: "A link to a record of another object.",
    icon: "arrow-up-right",
    label: "Reference",
    managedColumn: "uuid",
    valueSchema: () => z.union([z.string().trim().min(1).max(1000), z.number()]),
  },
  select: {
    description: "One option from a list.",
    icon: "circle-chevron-down",
    label: "Select",
    managedColumn: "text",
    valueSchema: selectValue,
  },
  text: {
    description: "A short line of text.",
    icon: "type",
    label: "Text",
    managedColumn: "text",
    valueSchema: () => z.string().max(TEXT_MAX),
  },
  timestamp: {
    description: "A date and time.",
    icon: "calendar-clock",
    label: "Timestamp",
    managedColumn: "timestamptz",
    valueSchema: () =>
      z.string().trim().refine(isIsoTimestamp, "Use an ISO date-time like 2025-01-31T09:30:00Z"),
  },
  url: {
    description: "A link or domain.",
    icon: "link",
    label: "URL",
    managedColumn: "text",
    valueSchema: () =>
      z.string().trim().max(2000).regex(URL_OR_DOMAIN, "Enter a URL or domain like acme.com"),
  },
};

for (const [type, spec] of Object.entries(CORE_TYPES)) {
  if (!isCoreAttributeType(type)) {
    continue;
  }
  registerFieldType({
    cellAction: null,
    description: spec.description,
    filterVariant: CORE_FILTER_VARIANT[type],
    icon: spec.icon,
    label: spec.label,
    managedColumn: spec.managedColumn,
    parseConfig: CONFIG_BY_TYPE[type] ?? noConfig,
    pluginConfig: null,
    pluginId: null,
    type,
    valueSchema: spec.valueSchema,
  });
}

/** Normalizes a full config object (contract shape first, then the type's own rules). */
export const parseAttributeConfig = (definition: FieldTypeDefinition, config: AttributeConfig) => {
  const parsed = attributeConfigSchema.safeParse(config);
  if (!parsed.success) {
    throw badRequest(parsed.error.issues[0]?.message ?? "Invalid attribute configuration.");
  }
  return definition.parseConfig(parsed.data);
};

/** What a value is validated against: the attribute's type, config, label and nullability. */
export interface ValueTarget {
  config: AttributeConfig;
  isNullable: boolean;
  label: string;
}

const TEXT_TYPES: ReadonlySet<string> = new Set(["text", "long_text"]);

const NUL = "\u0000";

/**
 * Whether any string in a value — json object keys included — holds a NUL character, which
 * Postgres text and jsonb refuse. Checked for every type, so such a write fails validation before
 * anything is written instead of half-way through.
 */
const isText = (value: JsonValue): value is string => typeof value === "string";

const isJsonObject = (value: JsonValue): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const containsNul = (value: JsonValue): boolean => {
  if (isText(value)) {
    return value.includes(NUL);
  }
  if (Array.isArray(value)) {
    return value.some(containsNul);
  }
  if (isJsonObject(value)) {
    return Object.entries(value).some(([key, inner]) => key.includes(NUL) || containsNul(inner));
  }
  return false;
};

/**
 * Validates one written value for an attribute and returns what to store. `""` clears non-text
 * fields (the grid sends it when a cell is emptied). Throws BAD_REQUEST naming the attribute.
 */
export const parseFieldValue = (
  definition: FieldTypeDefinition,
  target: ValueTarget,
  value: JsonValue,
): JsonValue => {
  const cleared = value === null || (value === "" && !TEXT_TYPES.has(definition.type));
  if (cleared) {
    if (!target.isNullable) {
      throw badRequest(`${target.label} is required.`);
    }
    return null;
  }
  const parsed = definition.valueSchema(target.config).safeParse(value);
  if (!parsed.success) {
    throw badRequest(`${target.label}: ${parsed.error.issues[0]?.message ?? "Invalid value"}`);
  }
  if (containsNul(parsed.data)) {
    throw badRequest(`${target.label}: text can't contain a NUL character.`);
  }
  return parsed.data;
};
