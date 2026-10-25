/**
 * The JSON Schema subset the schema-driven form renders: an object of string, number, integer,
 * boolean and enum properties (what plugin action inputs and plugin field configs use). Anything
 * else is reported as unsupported so the caller can say so instead of rendering a broken form.
 */
import { z } from "zod";

import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { jsonValueSchema } from "@repo/contract/crm/value-schema";

const enumValueSchema = z.union([z.string(), z.number(), z.boolean()]);

const propertySchema = z.object({
  default: jsonValueSchema.optional(),
  description: z.string().optional(),
  enum: z.array(enumValueSchema).optional(),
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
  description: string | null;
  key: string;
  label: string;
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
  | (FieldBase & { kind: "enum"; options: (string | number | boolean)[] });

export interface ParsedSchema {
  fields: SchemaField[];
  /** Property keys the form can't render (nested objects, arrays, …). */
  unsupported: string[];
}

/** "maxResults" / "max_results" → "Max results". */
export const humanizeKey = (key: string): string => {
  const words = key
    .replaceAll(/[_-]+/gu, " ")
    .replaceAll(/(?<lower>[a-z0-9])(?<upper>[A-Z])/gu, "$<lower> $<upper>")
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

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

const toField = (key: string, property: PropertySchema, required: boolean): SchemaField | null => {
  const base: FieldBase = {
    description: property.description ?? null,
    key,
    label: property.title ?? humanizeKey(key),
    required,
  };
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
  const fields: SchemaField[] = [];
  const unsupported: string[] = [];
  for (const [key, property] of Object.entries(parsed.data.properties)) {
    const field = toField(key, property, required.has(key));
    if (field) {
      fields.push(field);
    } else {
      unsupported.push(key);
    }
  }
  return { fields, unsupported };
};

/** Starting values: each property's `default`, else nothing (booleans start false). */
export const defaultValuesOf = (schema: JsonObject, fields: SchemaField[]): JsonObject => {
  const parsed = objectSchema.safeParse(schema);
  const properties = parsed.success ? parsed.data.properties : {};
  const values: JsonObject = {};
  for (const field of fields) {
    const fallback = properties[field.key]?.default;
    if (fallback !== undefined) {
      values[field.key] = fallback;
    } else if (field.kind === "boolean") {
      values[field.key] = false;
    }
  }
  return values;
};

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
    if (!number.success || Number.isNaN(number.data)) {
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

/** Values ready to submit: blanks dropped so the server applies its defaults. */
export const submittableValues = (fields: SchemaField[], values: JsonObject): JsonObject => {
  const result: JsonObject = {};
  for (const field of fields) {
    const value = values[field.key];
    if (value !== undefined && !isBlank(value)) {
      result[field.key] = value;
    }
  }
  return result;
};
