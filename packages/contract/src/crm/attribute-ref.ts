/**
 * `attributeRef()` marks an option in its JSON Schema (`ATTRIBUTE_REF_KEY`), so forms offer the
 * object's attributes and agents may name one by slug or label. Stored as the attribute's id; top
 * level of the options only.
 */
import { z } from "zod";

import { nameKey } from "../workspace/display-name";
import { unwrapped } from "../zod-walk";
import type { JsonObject, JsonValue } from "./value-schema";

export const ATTRIBUTE_REF_KEY = "x-dataembed-attribute";

export interface AttributeRefSpec {
  /** Empty: any type. */
  types: readonly string[];
}

/** A single reference is never `.default()`ed; `z.array(attributeRef(…))` may `.default([])`. */
export const attributeRef = ({ types = [] }: Partial<AttributeRefSpec> = {}) =>
  z
    .string()
    .min(1)
    .max(200)
    .meta({ [ATTRIBUTE_REF_KEY]: { types: [...types] } });

export interface AttributeRefField extends AttributeRefSpec {
  many: boolean;
}

const refSpecSchema = z.object({ types: z.array(z.string()) });

const refSpecOf = (schema: z.core.$ZodType): AttributeRefSpec | null => {
  const parsed = refSpecSchema.safeParse(z.globalRegistry.get(schema)?.[ATTRIBUTE_REF_KEY]);
  return parsed.success ? parsed.data : null;
};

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

const plainRefPropertySchema = z.union([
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
/** A nullable option's JSON Schema is `anyOf: [<the option>, { type: "null" }]`. */
const refPropertySchema = z.union([
  plainRefPropertySchema,
  z
    .object({ anyOf: z.tuple([plainRefPropertySchema, z.object({ type: z.literal("null") })]) })
    .transform((property) => property.anyOf[0]),
]);
const propertiesSchema = z.object({ properties: z.record(z.string(), z.unknown()) });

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
  | {
      eligible: readonly T[];
      found: T | null;
      key: string;
      name: string;
      ok: false;
      reason: "unknown" | "wrong_type";
    };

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

/** Whether a field or action declaring `types` takes an attribute of `type`: empty takes any. */
export const acceptsType = (types: readonly string[], type: string): boolean =>
  types.length === 0 || types.includes(type);

export const eligibleAttributes = <T extends { type: string }>(
  types: readonly string[],
  attributes: readonly T[],
): T[] => attributes.filter((attribute) => acceptsType(types, attribute.type));

const namesSchema = z.array(z.string());

const namesIn = (field: AttributeRefField, value: JsonValue): readonly string[] | null => {
  const parsed = field.many ? namesSchema.safeParse(value) : z.string().safeParse(value);
  if (!parsed.success) {
    return null;
  }
  return Array.isArray(parsed.data) ? parsed.data : [parsed.data];
};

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
      if (!found || !acceptsType(field.types, found.type)) {
        const eligible = eligibleAttributes(field.types, attributes);
        return { eligible, found, key, name, ok: false, reason: found ? "wrong_type" : "unknown" };
      }
      ids.push(found.id);
    }
    resolved[key] = field.many ? ids : (ids[0] ?? null);
  }
  return { ok: true, options: resolved };
};

export const sanitizeAttributeRefs = (
  options: JsonObject,
  fields: ReadonlyMap<string, AttributeRefField>,
  attributes: readonly RefAttribute[],
): JsonObject => {
  const byId = new Map(attributes.map((attribute) => [attribute.id, attribute]));
  const keeps = (field: AttributeRefField, id: string) => {
    const attribute = byId.get(id);
    return attribute !== undefined && acceptsType(field.types, attribute.type);
  };
  let dropped = false;
  const entries = Object.entries(options).flatMap(([key, value]): [string, JsonValue][] => {
    const field = fields.get(key);
    const ids = field ? namesIn(field, value) : null;
    if (!field || ids === null) {
      return [[key, value]];
    }
    const kept = ids.filter((id) => keeps(field, id));
    if (kept.length === ids.length) {
      return [[key, value]];
    }
    dropped = true;
    // A single reference to an attribute that is gone reads as not set.
    return field.many ? [[key, kept]] : [];
  });
  // As given when nothing dropped, so what is keyed on it holds.
  return dropped ? Object.fromEntries(entries) : options;
};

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
