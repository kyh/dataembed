import { z } from "zod";

import { unwrapped } from "../zod-walk";
import type { JsonObject, JsonValue } from "../value/value-schema";

/** Never a label, which a rename moves to another field (`findRef`); stored refs are ids. */
export const attributeRefSchema = z.string().trim().min(1).max(200).describe("Field slug or id");

/** What a stored config, and so an output, holds: the ref resolved, whatever the caller wrote. */
export const attributeIdSchema = attributeRefSchema.describe("Field id");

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

export interface AttributeRefOption extends AttributeRefSpec {
  many: boolean;
}

const refSpecSchema = z.object({ types: z.array(z.string()) });

const refSpecOf = (schema: z.core.$ZodType) => {
  const parsed = refSpecSchema.safeParse(z.globalRegistry.get(schema)?.[ATTRIBUTE_REF_KEY]);

  return parsed.success ? parsed.data : null;
};

export const attributeRefOptions = (options: z.ZodObject) =>
  new Map(
    Object.entries(options.shape).flatMap<[string, AttributeRefOption]>(([key, option]) => {
      const schema = unwrapped(option);
      const single = refSpecOf(schema);

      if (single) {
        return [[key, { many: false, types: single.types }]] satisfies [
          string,
          AttributeRefOption,
        ][];
      }

      const element = schema instanceof z.ZodArray ? refSpecOf(schema.element) : null;

      return (element ? [[key, { many: true, types: element.types }]] : []) satisfies [
        string,
        AttributeRefOption,
      ][];
    }),
  ) satisfies ReadonlyMap<string, AttributeRefOption>;

const plainRefPropertySchema = z.union([
  z.object({ [ATTRIBUTE_REF_KEY]: refSpecSchema }).transform(
    (property) =>
      ({
        many: false,
        types: property[ATTRIBUTE_REF_KEY].types,
      }) satisfies AttributeRefOption,
  ),
  z.object({ items: z.object({ [ATTRIBUTE_REF_KEY]: refSpecSchema }) }).transform(
    (property) =>
      ({
        many: true,
        types: property.items[ATTRIBUTE_REF_KEY].types,
      }) satisfies AttributeRefOption,
  ),
]);

const refPropertySchema = z.union([
  plainRefPropertySchema,
  z
    .object({ anyOf: z.tuple([plainRefPropertySchema, z.object({ type: z.literal("null") })]) })
    .transform((property) => property.anyOf[0]),
]);

const propertiesSchema = z.object({ properties: z.record(z.string(), z.unknown()) });

export const attributeRefOptionsOfJsonSchema = (schema: JsonObject) => {
  const parsed = propertiesSchema.safeParse(schema);

  if (!parsed.success) {
    return new Map() satisfies ReadonlyMap<string, AttributeRefOption>;
  }

  return new Map(
    Object.entries(parsed.data.properties).flatMap(([key, property]) => {
      const ref = refPropertySchema.safeParse(property);

      return ref.success ? [[key, ref.data] as const] : [];
    }),
  ) satisfies ReadonlyMap<string, AttributeRefOption>;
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

/**
 * By id or slug, never by label: a label is unique only among labels, so one could name another
 * field's slug, and a rename would point the same ref at a different field.
 */
export const findRef = <T extends RefAttribute>(attributes: readonly T[], ref: string) => {
  const name = ref.trim();

  return (
    attributes.find((attribute) => attribute.id === name) ??
    attributes.find((attribute) => attribute.slug === name) ??
    null
  );
};

const acceptsType = (types: readonly string[], type: string) =>
  types.length === 0 || types.includes(type);

export const eligibleAttributes = <T extends { type: string }>(
  types: readonly string[],
  attributes: readonly T[],
) => attributes.filter((attribute) => acceptsType(types, attribute.type));

const namesSchema = z.array(z.string());

const namesIn = (ref: AttributeRefOption, value: JsonValue) => {
  const parsed = ref.many ? namesSchema.safeParse(value) : z.string().safeParse(value);

  if (!parsed.success) {
    return null;
  }

  return Array.isArray(parsed.data) ? parsed.data : [parsed.data];
};

export const resolveAttributeRefs = <T extends RefAttribute>(
  options: JsonObject,
  refs: ReadonlyMap<string, AttributeRefOption>,
  attributes: readonly T[],
) => {
  const resolved: JsonObject = { ...options };

  for (const [key, ref] of refs) {
    const value = options[key];
    const names = value === undefined ? null : namesIn(ref, value);

    if (names === null) {
      continue;
    }

    const ids: string[] = [];

    for (const name of names) {
      const found = findRef(attributes, name);

      if (!found || !acceptsType(ref.types, found.type)) {
        const eligible = eligibleAttributes(ref.types, attributes);

        return {
          eligible,
          found,
          key,
          name,
          ok: false,
          reason: found ? "wrong_type" : "unknown",
        } satisfies RefResolution<T>;
      }

      ids.push(found.id);
    }

    resolved[key] = ref.many ? ids : (ids[0] ?? null);
  }

  return { ok: true, options: resolved } satisfies RefResolution<T>;
};

export const sanitizeAttributeRefs = (
  options: JsonObject,
  refs: ReadonlyMap<string, AttributeRefOption>,
  attributes: readonly RefAttribute[],
) => {
  const byId = new Map(attributes.map((attribute) => [attribute.id, attribute]));

  const keeps = (ref: AttributeRefOption, id: string) => {
    const attribute = byId.get(id);

    return attribute !== undefined && acceptsType(ref.types, attribute.type);
  };

  let dropped = false;

  const entries = Object.entries(options).flatMap(([key, value]) => {
    const ref = refs.get(key);
    const ids = ref ? namesIn(ref, value) : null;

    if (!ref || ids === null) {
      return [[key, value]];
    }

    const kept = ids.filter((id) => keeps(ref, id));

    if (kept.length === ids.length) {
      return [[key, value]];
    }

    dropped = true;

    return ref.many ? [[key, kept]] : [];
  });

  return dropped ? Object.fromEntries(entries) : options;
};

export const presentAttributeRefs = (
  options: JsonObject,
  refs: ReadonlyMap<string, AttributeRefOption>,
  slugOf: (id: string) => string | undefined,
) => {
  const presented: JsonObject = { ...options };

  for (const [key, ref] of refs) {
    const value = options[key];
    const ids = value === undefined ? null : namesIn(ref, value);

    if (ids !== null) {
      const slugs = ids.map((id) => slugOf(id) ?? id);
      presented[key] = ref.many ? slugs : (slugs[0] ?? null);
    }
  }

  return presented;
};
