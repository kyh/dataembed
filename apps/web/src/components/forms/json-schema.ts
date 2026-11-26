import { fieldRefOptionsOfJsonSchema } from "@repo/contract/field/field-ref";
import { keyLabel } from "@repo/contract/text";
import type { JsonObject, JsonValue } from "@repo/contract/value/value-schema";
import { jsonObjectSchema, jsonValueSchema } from "@repo/contract/value/value-schema";
import { z } from "zod";

const enumValueSchema = z.union([z.string(), z.number(), z.boolean()]);

const propertySchema = z.object({
  default: jsonValueSchema.optional(),
  description: z.string().optional(),
  enum: z.array(enumValueSchema).optional(),
  examples: z.array(jsonValueSchema).optional(),
  maxLength: z.number().int().optional(),
  maximum: z.number().optional(),
  minLength: z.number().int().optional(),
  minimum: z.number().optional(),
  title: z.string().optional(),
  type: z.union([z.string(), z.array(z.string())]).optional(),
});

type PropertySchema = z.infer<typeof propertySchema>;

const objectSchema = z.object({
  properties: z.record(z.string(), propertySchema).default({}),
  required: z.array(z.string()).default([]),
});

const TEXTAREA_THRESHOLD = 200;

const PATH_SYNTAX = /[.[\]]/u;

interface ItemBase {
  defaultValue: JsonValue | undefined;
  description: string | null;
  key: string;
  label: string;
  placeholder: string | null;
  required: boolean;
}

export type SchemaFormItem =
  | (ItemBase & {
      kind: "text";
      maxLength: number | null;
      minLength: number | null;
      multiline: boolean;
    })
  | (ItemBase & {
      integer: boolean;
      kind: "number";
      maximum: number | null;
      minimum: number | null;
    })
  | (ItemBase & { kind: "boolean" })
  | (ItemBase & { kind: "enum"; options: (string | number | boolean)[] })
  | (ItemBase & { kind: "field"; many: boolean; types: readonly string[] });

interface ParsedSchema {
  items: SchemaFormItem[];
  unsupported: string[];
}

const primaryType: (type: PropertySchema["type"]) => string | null = (
  type: PropertySchema["type"],
) => {
  if (type === undefined) {
    return null;
  }

  if (!Array.isArray(type)) {
    return type;
  }

  return type.find((candidate) => candidate !== "null") ?? null;
};

const placeholderSchema = z.union([z.string(), z.number()]);

const baseOf: (key: string, property: PropertySchema, required: boolean) => ItemBase = (
  key: string,
  property: PropertySchema,
  required: boolean,
) => {
  const example = placeholderSchema.safeParse(property.examples?.[0]);

  return {
    defaultValue: property.default,
    description: property.description ?? null,
    key,
    label: property.title ?? keyLabel(key),
    placeholder: example.success ? String(example.data) : null,
    required,
  };
};

const toItem: (base: ItemBase, property: PropertySchema) => SchemaFormItem | null = (
  base: ItemBase,
  property: PropertySchema,
) => {
  if (property.enum && property.enum.length > 0) {
    return { ...base, kind: "enum", options: property.enum };
  }

  switch (primaryType(property.type)) {
    case "string": {
      return {
        ...base,
        kind: "text",
        maxLength: property.maxLength ?? null,
        minLength: property.minLength ?? null,
        multiline: (property.maxLength ?? 0) > TEXTAREA_THRESHOLD,
      };
    }

    case "number":
    case "integer": {
      return {
        ...base,
        integer: primaryType(property.type) === "integer",
        kind: "number",
        maximum: property.maximum ?? null,
        minimum: property.minimum ?? null,
      };
    }

    case "boolean": {
      return { ...base, kind: "boolean" };
    }

    default: {
      return null;
    }
  }
};

/** An invalid schema yields no items. */
export const parseObjectSchema: (schema: JsonObject) => ParsedSchema = (schema: JsonObject) => {
  const parsed = objectSchema.safeParse(schema);

  if (!parsed.success) {
    return { items: [], unsupported: [] };
  }

  const required = new Set(parsed.data.required);
  const refs = fieldRefOptionsOfJsonSchema(schema);
  const items: SchemaFormItem[] = [];
  const unsupported: string[] = [];

  for (const [key, property] of Object.entries(parsed.data.properties)) {
    const base = baseOf(key, property, required.has(key));
    const ref = refs.get(key);
    const item = ref ? { ...base, kind: "field" as const, ...ref } : toItem(base, property);

    if (item && !PATH_SYNTAX.test(key)) {
      items.push(item);
    } else {
      unsupported.push(key);
    }
  }

  return { items, unsupported };
};

/** A zod object as the server sends one: its input side, so a key with a default is optional. */
export const itemsOfZodSchema: (schema: z.ZodObject) => ParsedSchema = (schema: z.ZodObject) =>
  parseObjectSchema(jsonObjectSchema.parse(z.toJSONSchema(schema, { io: "input" })));

/**
 * An item's value as its control holds it: blank is "" or null, and an option is its text. Not a
 * JSON value, since TanStack Form can't type field paths over a recursive type.
 */
type FormValue = string | number | boolean | null | string[];

export type FormValues = Record<string, FormValue>;

const textSchema = z.union([z.string(), z.number()]).transform(String);
const idsSchema = z.array(z.string());

const formValueOf: (item: SchemaFormItem, value: JsonValue | undefined) => FormValue = (
  item: SchemaFormItem,
  value: JsonValue | undefined,
) => {
  switch (item.kind) {
    case "field": {
      return item.many
        ? (idsSchema.safeParse(value).data ?? [])
        : (z.string().safeParse(value).data ?? null);
    }

    case "boolean": {
      return value === true;
    }

    case "enum": {
      const stored = enumValueSchema.safeParse(value);

      const option = item.options.find(
        (candidate) => stored.success && String(candidate) === String(stored.data),
      );

      return option === undefined ? null : String(option);
    }

    case "number": {
      return z.number().safeParse(value).data ?? null;
    }

    case "text": {
      return textSchema.safeParse(value).data ?? "";
    }

    default: {
      const exhaustive: never = item;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

/** Each item's stored value, else its `default`, else blank (a boolean starts false). */
export const initialValuesOf: (items: SchemaFormItem[], values?: JsonObject) => FormValues = (
  items: SchemaFormItem[],
  values: JsonObject = {},
) =>
  Object.fromEntries(
    items.map((item) => [item.key, formValueOf(item, values[item.key] ?? item.defaultValue)]),
  );

const jsonValueOf: (item: SchemaFormItem, value: FormValue | undefined) => JsonValue | undefined = (
  item: SchemaFormItem,
  value: FormValue | undefined,
) => {
  const filled = value === undefined || value === null || value === "" ? null : value;

  return filled !== null && item.kind === "enum"
    ? item.options.find((option) => String(option) === filled)
    : (filled ?? undefined);
};

/** `omit`: the server applies its default (action inputs); `reset`: null resets stored settings. */
type BlankValues = "omit" | "reset";

export const submittableValues: (
  items: SchemaFormItem[],
  values: FormValues,
  blank?: BlankValues,
) => JsonObject = (items: SchemaFormItem[], values: FormValues, blank: BlankValues = "omit") =>
  Object.fromEntries(
    items.flatMap((item) => {
      const value = jsonValueOf(item, values[item.key]);

      if (value !== undefined) {
        return [[item.key, value]];
      }

      return blank === "reset" ? [[item.key, null]] : [];
    }),
  );

/**
 * zod's reading of a plugin's JSON Schema, to check a form before it's sent. zod calls
 * `fromJSONSchema` semi-experimental, and it throws on keywords zod can't express (`not`, `if`):
 * the server's check is then the only one.
 */
export const zodOfJsonSchema: (schema: JsonObject) => z.ZodType = (schema: JsonObject) => {
  try {
    return z.fromJSONSchema(schema);
  } catch {
    return z.unknown();
  }
};

const messageOf: (label: string, issue: z.core.$ZodRawIssue) => string | null = (
  label: string,
  issue: z.core.$ZodRawIssue,
) => {
  if (issue.input === undefined) {
    return `${label} is required.`;
  }

  switch (issue.code) {
    case "invalid_type": {
      return issue.expected === "int" ? `${label} must be a whole number.` : null;
    }

    case "too_small": {
      if (issue.origin === "string") {
        return `${label} needs at least ${issue.minimum} characters.`;
      }

      const bound = issue.inclusive === false ? "more than" : "at least";

      return issue.origin === "number" ? `${label} must be ${bound} ${issue.minimum}.` : null;
    }

    case "too_big": {
      if (issue.origin === "string") {
        return `${label} can be at most ${issue.maximum} characters.`;
      }

      const bound = issue.inclusive === false ? "less than" : "at most";

      return issue.origin === "number" ? `${label} must be ${bound} ${issue.maximum}.` : null;
    }

    default: {
      return null;
    }
  }
};

/**
 * What `schema` says of the values the form would submit (blanks left out): each item's first
 * problem, by its key. One about a key the form doesn't show is the server's to report.
 */
export const itemProblems: (
  schema: z.ZodType,
  items: SchemaFormItem[],
  values: FormValues,
) => Record<string, string> = (schema: z.ZodType, items: SchemaFormItem[], values: FormValues) => {
  const labels = new Map<PropertyKey, string>(items.map((item) => [item.key, item.label]));

  const result = schema.safeParse(submittableValues(items, values), {
    error: (issue) => {
      const [key] = issue.path ?? [];
      const label = key === undefined ? undefined : labels.get(key);

      return label === undefined ? undefined : (messageOf(label, issue) ?? undefined);
    },
  });

  const problems = new Map<PropertyKey, string>();

  for (const {
    message,
    path: [key],
  } of result.error?.issues ?? []) {
    if (key !== undefined && labels.has(key) && !problems.has(key)) {
      problems.set(key, message);
    }
  }

  return Object.fromEntries(problems);
};
