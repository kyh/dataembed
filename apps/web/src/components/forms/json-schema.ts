import { z } from "zod";

import { attributeRefFieldsOfJsonSchema } from "@repo/contract/crm/attribute-ref";
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema, jsonValueSchema } from "@repo/contract/crm/value-schema";
import { fieldLabel } from "@repo/contract/text";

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

interface FieldBase {
  defaultValue: JsonValue | undefined;
  description: string | null;
  key: string;
  label: string;
  placeholder: string | null;
  required: boolean;
}

export type SchemaField =
  | (FieldBase & {
      kind: "text";
      maxLength: number | null;
      minLength: number | null;
      multiline: boolean;
    })
  | (FieldBase & {
      integer: boolean;
      kind: "number";
      maximum: number | null;
      minimum: number | null;
    })
  | (FieldBase & { kind: "boolean" })
  | (FieldBase & { kind: "enum"; options: (string | number | boolean)[] })
  | (FieldBase & { kind: "attribute"; many: boolean; types: readonly string[] });

interface ParsedSchema {
  fields: SchemaField[];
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

const baseOf: (key: string, property: PropertySchema, required: boolean) => FieldBase = (
  key: string,
  property: PropertySchema,
  required: boolean,
) => {
  const example = placeholderSchema.safeParse(property.examples?.[0]);

  return {
    defaultValue: property.default,
    description: property.description ?? null,
    key,
    label: property.title ?? fieldLabel(key),
    placeholder: example.success ? String(example.data) : null,
    required,
  };
};

const toField: (base: FieldBase, property: PropertySchema) => SchemaField | null = (
  base: FieldBase,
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

/** An invalid schema yields no fields. */
export const parseObjectSchema: (schema: JsonObject) => ParsedSchema = (schema: JsonObject) => {
  const parsed = objectSchema.safeParse(schema);

  if (!parsed.success) {
    return { fields: [], unsupported: [] };
  }

  const required = new Set(parsed.data.required);
  const refs = attributeRefFieldsOfJsonSchema(schema);
  const fields: SchemaField[] = [];
  const unsupported: string[] = [];

  for (const [key, property] of Object.entries(parsed.data.properties)) {
    const base = baseOf(key, property, required.has(key));
    const ref = refs.get(key);
    const field = ref ? { ...base, kind: "attribute" as const, ...ref } : toField(base, property);

    if (field && !PATH_SYNTAX.test(key)) {
      fields.push(field);
    } else {
      unsupported.push(key);
    }
  }

  return { fields, unsupported };
};

/** A zod object as the server sends one: its input side, so a field with a default is optional. */
export const fieldsOfZodSchema: (schema: z.ZodObject) => ParsedSchema = (schema: z.ZodObject) =>
  parseObjectSchema(jsonObjectSchema.parse(z.toJSONSchema(schema, { io: "input" })));

/**
 * A field's value as its control holds it: blank is "" or null, and an option is its text. Not a
 * JSON value, since TanStack Form can't type field paths over a recursive type.
 */
type FormValue = string | number | boolean | null | string[];

export type FormValues = Record<string, FormValue>;

const textSchema = z.union([z.string(), z.number()]).transform(String);
const idsSchema = z.array(z.string());

const formValueOf: (field: SchemaField, value: JsonValue | undefined) => FormValue = (
  field: SchemaField,
  value: JsonValue | undefined,
) => {
  switch (field.kind) {
    case "attribute": {
      return field.many
        ? (idsSchema.safeParse(value).data ?? [])
        : (z.string().safeParse(value).data ?? null);
    }

    case "boolean": {
      return value === true;
    }

    case "enum": {
      const stored = enumValueSchema.safeParse(value);

      const option = field.options.find(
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
      return field satisfies never;
    }
  }
};

/** Each field's stored value, else its `default`, else blank (a boolean starts false). */
export const initialValuesOf: (fields: SchemaField[], values?: JsonObject) => FormValues = (
  fields: SchemaField[],
  values: JsonObject = {},
) =>
  Object.fromEntries(
    fields.map((field) => [field.key, formValueOf(field, values[field.key] ?? field.defaultValue)]),
  );

const jsonValueOf: (field: SchemaField, value: FormValue | undefined) => JsonValue | undefined = (
  field: SchemaField,
  value: FormValue | undefined,
) => {
  if (value === undefined || value === null || value === "") {
    return;
  }

  return field.kind === "enum" ? field.options.find((option) => String(option) === value) : value;
};

/** `omit`: the server applies its default (action inputs); `reset`: null resets stored settings. */
export type BlankValues = "omit" | "reset";

export const submittableValues: (
  fields: SchemaField[],
  values: FormValues,
  blank?: BlankValues,
) => JsonObject = (fields: SchemaField[], values: FormValues, blank: BlankValues = "omit") =>
  Object.fromEntries(
    fields.flatMap((field) => {
      const value = jsonValueOf(field, values[field.key]);

      if (value !== undefined) {
        return [[field.key, value]];
      }

      return blank === "reset" ? [[field.key, null]] : [];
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

const messageOf: (label: string, issue: z.core.$ZodRawIssue) => string | undefined = (
  label: string,
  issue: z.core.$ZodRawIssue,
) => {
  if (issue.input === undefined) {
    return `${label} is required.`;
  }

  switch (issue.code) {
    case "invalid_type": {
      return issue.expected === "int" ? `${label} must be a whole number.` : undefined;
    }

    case "too_small": {
      if (issue.origin === "string") {
        return `${label} needs at least ${issue.minimum} characters.`;
      }

      const bound = issue.inclusive === false ? "more than" : "at least";

      return issue.origin === "number" ? `${label} must be ${bound} ${issue.minimum}.` : undefined;
    }

    case "too_big": {
      if (issue.origin === "string") {
        return `${label} can be at most ${issue.maximum} characters.`;
      }

      const bound = issue.inclusive === false ? "less than" : "at most";

      return issue.origin === "number" ? `${label} must be ${bound} ${issue.maximum}.` : undefined;
    }

    default: {
      break;
    }
  }
};

/**
 * What `schema` says of the values the form would submit (blanks left out): each field's first
 * problem, by its key. One about a key the form doesn't show is the server's to report.
 */
export const fieldProblems: (
  schema: z.ZodType,
  fields: SchemaField[],
  values: FormValues,
) => Record<string, string> = (schema: z.ZodType, fields: SchemaField[], values: FormValues) => {
  const labels = new Map<PropertyKey, string>(fields.map((field) => [field.key, field.label]));

  const result = schema.safeParse(submittableValues(fields, values), {
    error: (issue) => {
      const [key] = issue.path ?? [];
      const label = key === undefined ? undefined : labels.get(key);

      return label === undefined ? undefined : messageOf(label, issue);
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
