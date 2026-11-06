/**
 * The JSON Schema subset the schema-driven form renders: an object of string, number, integer,
 * boolean and enum properties, plus options that name attributes (`ATTRIBUTE_REF_KEY`, one or a
 * list). That is what plugin action inputs, plugin settings and contribution options use. Anything
 * else is reported as unsupported so the caller can say so instead of rendering a broken form.
 */
import { z } from "zod";

import { attributeRefFieldsOfJsonSchema } from "@repo/contract/crm/attribute-ref";
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { jsonValueSchema } from "@repo/contract/crm/value-schema";
import { humanize } from "@repo/contract/text";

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

/** Text longer than this renders as a textarea. */
const TEXTAREA_THRESHOLD = 200;

interface FieldBase {
  /** The property's `default`, the value the form starts with. */
  defaultValue: JsonValue | undefined;
  description: string | null;
  key: string;
  label: string;
  /** The property's first example, shown while the field is empty. */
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
  /** Names attributes of the object (by id): one, or a list (`many`); `types` empty takes any. */
  | (FieldBase & { kind: "attribute"; many: boolean; types: readonly string[] });

interface ParsedSchema {
  fields: SchemaField[];
  /** Property keys the form can't render (nested objects, arrays, …). */
  unsupported: string[];
}

/** `"string"` or `["string", "null"]` → `"string"`. */
const primaryType = (type: PropertySchema["type"]): string | null => {
  if (type === undefined) {
    return null;
  }
  if (!Array.isArray(type)) {
    return type;
  }
  return type.find((candidate) => candidate !== "null") ?? null;
};

const placeholderSchema = z.union([z.string(), z.number()]);

const baseOf = (key: string, property: PropertySchema, required: boolean): FieldBase => {
  const example = placeholderSchema.safeParse(property.examples?.[0]);
  return {
    defaultValue: property.default,
    description: property.description ?? null,
    key,
    label: property.title ?? humanize(key),
    placeholder: example.success ? String(example.data) : null,
    required,
  };
};

const toField = (base: FieldBase, property: PropertySchema): SchemaField | null => {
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

/** Reads a JSON Schema object into renderable fields; invalid schemas yield no fields. */
export const parseObjectSchema = (schema: JsonObject): ParsedSchema => {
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
    if (field) {
      fields.push(field);
    } else {
      unsupported.push(key);
    }
  }
  return { fields, unsupported };
};

/** A field's starting value: its `default`, else nothing (booleans start false, lists empty). */
const startingValue = (field: SchemaField): JsonValue | undefined => {
  if (field.defaultValue !== undefined) {
    return field.defaultValue;
  }
  if (field.kind === "boolean") {
    return false;
  }
  return field.kind === "attribute" && field.many ? [] : undefined;
};

/** Starting values: `values` where it has one (what is stored), else each field's default. */
export const initialValuesOf = (fields: SchemaField[], values: JsonObject = {}): JsonObject =>
  Object.fromEntries(
    fields.flatMap((field): [string, JsonValue][] => {
      const value = values[field.key] ?? startingValue(field);
      return value === undefined ? [] : [[field.key, value]];
    }),
  );

const isBlank = (value: JsonValue | undefined) =>
  value === undefined || value === null || value === "";

/** The first problem with one field's value, or null when it's acceptable. */
export const fieldError = (field: SchemaField, value: JsonValue | undefined): string | null => {
  if (isBlank(value)) {
    return field.required && field.kind !== "boolean" ? `${field.label} is required.` : null;
  }
  if (field.kind === "text") {
    const text = z.string().safeParse(value);
    if (!text.success) {
      return `${field.label} must be text.`;
    }
    if (field.minLength !== null && text.data.length < field.minLength) {
      return `${field.label} needs at least ${field.minLength} characters.`;
    }
    if (field.maxLength !== null && text.data.length > field.maxLength) {
      return `${field.label} can be at most ${field.maxLength} characters.`;
    }
  }
  if (field.kind === "number") {
    const number = z.number().safeParse(value);
    if (!number.success) {
      return `${field.label} must be a number.`;
    }
    if (field.integer && !Number.isInteger(number.data)) {
      return `${field.label} must be a whole number.`;
    }
    if (field.minimum !== null && number.data < field.minimum) {
      return `${field.label} must be at least ${field.minimum}.`;
    }
    if (field.maximum !== null && number.data > field.maximum) {
      return `${field.label} must be at most ${field.maximum}.`;
    }
  }
  return null;
};

/**
 * What a cleared field submits: `omit` drops it (the server applies its default; action inputs),
 * `reset` sends null (stored settings, where null resets one to its default).
 */
export type BlankValues = "omit" | "reset";

/** Values ready to submit, cleared fields as `blank` says. */
export const submittableValues = (
  fields: SchemaField[],
  values: JsonObject,
  blank: BlankValues = "omit",
): JsonObject =>
  Object.fromEntries(
    fields.flatMap((field): [string, JsonValue][] => {
      const value = values[field.key];
      if (!isBlank(value)) {
        return [[field.key, value ?? null]];
      }
      return blank === "reset" ? [[field.key, null]] : [];
    }),
  );

/** The submitted values that differ from `stored` (a form over stored values saves only those). */
export const changedValues = (submitted: JsonObject, stored: JsonObject): JsonObject =>
  Object.fromEntries(
    Object.entries(submitted).filter(
      ([key, value]) => JSON.stringify(value) !== JSON.stringify(stored[key] ?? null),
    ),
  );
