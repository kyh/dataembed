/**
 * Options that name attributes of the object they apply to (a board's group-by field, the fields a
 * record section shows). Declared with `attributeRef()`, which marks the field in its JSON Schema
 * (`ATTRIBUTE_REF_KEY`), so forms offer the object's attributes and agents may name one by slug or
 * label. Written as an id, slug or label and stored as the attribute's id; read back without the
 * attributes that are gone, and shown to agents by slug. A field holds one reference or a list of
 * them, at the top level of the options only.
 */
import { z } from "zod";

import { nameKey } from "../workspace/display-name";
import type { JsonObject, JsonValue } from "./value-schema";

/** The JSON Schema key an attribute-naming option carries (forms and agents read it). */
export const ATTRIBUTE_REF_KEY = "x-dataembed-attribute";

export interface AttributeRefSpec {
  /** Full field-type ids it takes; empty: any type. */
  types: readonly string[];
}

/**
 * An option naming one attribute of the object: written as id, slug or label, stored as id.
 * Top-level only. A single reference is never `.default()`ed; `z.array(attributeRef(…))` may
 * `.default([])`.
 */
export const attributeRef = ({ types = [] }: Partial<AttributeRefSpec> = {}) =>
  z
    .string()
    .min(1)
    .max(200)
    .meta({ [ATTRIBUTE_REF_KEY]: { types: [...types] } });

export interface AttributeRefField extends AttributeRefSpec {
  /** A list of references (`z.array(attributeRef())`) rather than one. */
  many: boolean;
}

const refSpecSchema = z.object({ types: z.array(z.string()) });

/** The reference a schema declares itself (its own metadata, not a wrapped one's). */
const refSpecOf = (schema: z.core.$ZodType): AttributeRefSpec | null => {
  const parsed = refSpecSchema.safeParse(z.globalRegistry.get(schema)?.[ATTRIBUTE_REF_KEY]);
  return parsed.success ? parsed.data : null;
};

/** A field's schema without its `.optional()` and `.default()` wrappers. */
const unwrapped = (schema: z.core.$ZodType): z.core.$ZodType =>
  schema instanceof z.ZodOptional || schema instanceof z.ZodDefault
    ? unwrapped(schema.unwrap())
    : schema;

/** The top-level fields of an options schema declared with attributeRef (unwraps optional/default). */
export const attributeRefFields = (options: z.ZodObject): ReadonlyMap<string, AttributeRefField> =>
  new Map(
    Object.entries(options.shape).flatMap(([key, field]): [string, AttributeRefField][] => {
      const schema = unwrapped(field);
      const single = refSpecOf(schema);
      if (single) {
        return [[key, { many: false, types: single.types }]];
      }
      const element = schema instanceof z.ZodArray ? refSpecOf(schema.element) : null;
      return element ? [[key, { many: true, types: element.types }]] : [];
    }),
  );

const refPropertySchema = z.union([
  z.object({ [ATTRIBUTE_REF_KEY]: refSpecSchema }).transform((property): AttributeRefField => ({
    many: false,
    types: property[ATTRIBUTE_REF_KEY].types,
  })),
  z
    .object({ items: z.object({ [ATTRIBUTE_REF_KEY]: refSpecSchema }) })
    .transform((property): AttributeRefField => ({
      many: true,
      types: property.items[ATTRIBUTE_REF_KEY].types,
    })),
]);
const propertiesSchema = z.object({ properties: z.record(z.string(), z.unknown()) });

/** The same, read from its JSON Schema (`z.toJSONSchema(…, { io: "input" })`): the form uses it. */
export const attributeRefFieldsOfJsonSchema = (
  schema: JsonObject,
): ReadonlyMap<string, AttributeRefField> => {
  const parsed = propertiesSchema.safeParse(schema);
  if (!parsed.success) {
    return new Map();
  }
  return new Map(
    Object.entries(parsed.data.properties).flatMap(([key, property]) => {
      const field = refPropertySchema.safeParse(property);
      return field.success ? [[key, field.data] as const] : [];
    }),
  );
};

export interface RefAttribute {
  id: string;
  label: string;
  slug: string;
  type: string;
}

export type RefResolution<T extends RefAttribute> =
  | { ok: true; options: JsonObject }
  /** `name` named nothing (`unknown`) or an attribute of a type the field doesn't take (`wrong_type`). */
  | {
      eligible: readonly T[];
      found: T | null;
      key: string;
      name: string;
      ok: false;
      reason: "unknown" | "wrong_type";
    };

/** The attribute a reference names: by id, then slug, then label (case-insensitive). */
export const findRef = <T extends RefAttribute>(
  attributes: readonly T[],
  ref: string,
): T | null => {
  const name = ref.trim();
  const key = nameKey(name);
  return (
    attributes.find((attribute) => attribute.id === name) ??
    attributes.find((attribute) => attribute.slug === name.toLowerCase()) ??
    attributes.find((attribute) => nameKey(attribute.label) === key) ??
    null
  );
};

const takes = (field: AttributeRefSpec, type: string) =>
  field.types.length === 0 || field.types.includes(type);

const namesSchema = z.array(z.string());

/** A field's references as written: one name, a list of them, or null when it holds neither. */
const namesIn = (field: AttributeRefField, value: JsonValue): readonly string[] | null => {
  const parsed = field.many ? namesSchema.safeParse(value) : z.string().safeParse(value);
  if (!parsed.success) {
    return null;
  }
  return Array.isArray(parsed.data) ? parsed.data : [parsed.data];
};

/** On write: each reference given by id, slug or label (case-insensitive) becomes the attribute's id. */
export const resolveAttributeRefs = <T extends RefAttribute>(
  options: JsonObject,
  fields: ReadonlyMap<string, AttributeRefField>,
  attributes: readonly T[],
): RefResolution<T> => {
  const resolved: JsonObject = { ...options };
  for (const [key, field] of fields) {
    const value = options[key];
    const names = value === undefined ? null : namesIn(field, value);
    if (names === null) {
      // Missing, or not a reference at all: the options schema refuses it, naming the field.
      continue;
    }
    const ids: string[] = [];
    for (const name of names) {
      const found = findRef(attributes, name);
      if (!found || !takes(field, found.type)) {
        const eligible = attributes.filter((attribute) => takes(field, attribute.type));
        return { eligible, found, key, name, ok: false, reason: found ? "wrong_type" : "unknown" };
      }
      ids.push(found.id);
    }
    resolved[key] = field.many ? ids : (ids[0] ?? null);
  }
  return { ok: true, options: resolved };
};

/** On read: drops references to attributes that are gone or no longer of an allowed type (lists filtered). */
export const sanitizeAttributeRefs = (
  options: JsonObject,
  fields: ReadonlyMap<string, AttributeRefField>,
  attributes: readonly RefAttribute[],
): JsonObject => {
  const byId = new Map(attributes.map((attribute) => [attribute.id, attribute]));
  const keeps = (field: AttributeRefField, id: string) => {
    const attribute = byId.get(id);
    return attribute !== undefined && takes(field, attribute.type);
  };
  return Object.fromEntries(
    Object.entries(options).flatMap(([key, value]): [string, JsonValue][] => {
      const field = fields.get(key);
      const ids = field ? namesIn(field, value) : null;
      if (!field || ids === null) {
        return [[key, value]];
      }
      if (field.many) {
        return [[key, ids.filter((id) => keeps(field, id))]];
      }
      // A single reference to an attribute that is gone reads as not set.
      return ids.every((id) => keeps(field, id)) ? [[key, value]] : [];
    }),
  );
};

/** For agents: ids become slugs (`slugOf` undefined leaves the id). */
export const presentAttributeRefs = (
  options: JsonObject,
  fields: ReadonlyMap<string, AttributeRefField>,
  slugOf: (id: string) => string | undefined,
): JsonObject => {
  const presented: JsonObject = { ...options };
  for (const [key, field] of fields) {
    const value = options[key];
    const ids = value === undefined ? null : namesIn(field, value);
    if (ids !== null) {
      const slugs = ids.map((id) => slugOf(id) ?? id);
      presented[key] = field.many ? slugs : (slugs[0] ?? null);
    }
  }
  return presented;
};
