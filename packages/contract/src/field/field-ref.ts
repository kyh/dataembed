import { z } from "zod";

import type { JsonObject, JsonValue } from "../value/value-schema.ts";
import { unwrapped } from "../zod-walk.ts";

/** Never a label, which a rename moves to another field (`findRef`); stored refs are ids. */
export const fieldRefSchema = z.string().trim().min(1).max(200).describe("Field slug or id");

/** What a stored config, and so an output, holds: the ref resolved, whatever the caller wrote. */
export const fieldIdSchema = fieldRefSchema.describe("Field id");

export const FIELD_REF_KEY = "x-dataembed-field";

export interface FieldRefSpec {
  /** Slugs: a view made without asking starts on a field so named, and isn't offered without one. */
  names?: readonly string[];
  /** Empty: any type. */
  types: readonly string[];
}

/** A single reference is never `.default()`ed; `z.array(fieldRef(…))` may `.default([])`. */
export const fieldRef = ({ names, types = [] }: Partial<FieldRefSpec> = {}) =>
  z
    .string()
    .min(1)
    .max(200)
    .meta({ [FIELD_REF_KEY]: { ...(names && { names: [...names] }), types: [...types] } });

export interface FieldRefOption extends FieldRefSpec {
  many: boolean;
}

const refSpecSchema = z.object({
  names: z.array(z.string()).optional(),
  types: z.array(z.string()),
});

const refSpecOf = (schema: z.core.$ZodType) => {
  const parsed = refSpecSchema.safeParse(z.globalRegistry.get(schema)?.[FIELD_REF_KEY]);

  return parsed.success ? parsed.data : null;
};

export const fieldRefOptions = (options: z.ZodObject<Record<string, z.ZodType>>) =>
  new Map(
    Object.entries(options.shape).flatMap<[string, FieldRefOption]>(([key, option]) => {
      const schema = unwrapped(option);
      const single = refSpecOf(schema);

      if (single) {
        return [[key, { ...single, many: false }]] satisfies [string, FieldRefOption][];
      }

      const element = schema instanceof z.ZodArray ? refSpecOf(schema.element) : null;

      return (element ? [[key, { ...element, many: true }]] : []) satisfies [
        string,
        FieldRefOption,
      ][];
    }),
  ) satisfies ReadonlyMap<string, FieldRefOption>;

const plainRefPropertySchema = z.union([
  z.object({ [FIELD_REF_KEY]: refSpecSchema }).transform(
    (property) =>
      ({
        ...property[FIELD_REF_KEY],
        many: false,
      }) satisfies FieldRefOption,
  ),
  z.object({ items: z.object({ [FIELD_REF_KEY]: refSpecSchema }) }).transform(
    (property) =>
      ({
        ...property.items[FIELD_REF_KEY],
        many: true,
      }) satisfies FieldRefOption,
  ),
]);

const refPropertySchema = z.union([
  plainRefPropertySchema,
  z
    .object({ anyOf: z.tuple([plainRefPropertySchema, z.object({ type: z.literal("null") })]) })
    .transform((property) => property.anyOf[0]),
]);

const propertiesSchema = z.object({ properties: z.record(z.string(), z.unknown()) });

export const fieldRefOptionsOfJsonSchema = (schema: JsonObject) => {
  const parsed = propertiesSchema.safeParse(schema);

  if (!parsed.success) {
    return new Map<string, FieldRefOption>();
  }

  return new Map(
    Object.entries(parsed.data.properties).flatMap(([key, property]) => {
      const ref = refPropertySchema.safeParse(property);

      return ref.success ? [[key, ref.data] as const] : [];
    }),
  ) satisfies ReadonlyMap<string, FieldRefOption>;
};

export interface RefField {
  id: string;
  label: string;
  slug: string;
  type: string;
}

export type RefResolution<T extends RefField> =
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
export const findRef = <T extends RefField>(fields: readonly T[], ref: string) => {
  const name = ref.trim();

  return (
    fields.find((field) => field.id === name) ?? fields.find((field) => field.slug === name) ?? null
  );
};

const acceptsType = (types: readonly string[], type: string) =>
  types.length === 0 || types.includes(type);

export const eligibleFields = <T extends { type: string }>(
  types: readonly string[],
  fields: readonly T[],
) => fields.filter((field) => acceptsType(types, field.type));

const namesSchema = z.array(z.string());

const namesIn = (ref: FieldRefOption, value: JsonValue) => {
  const parsed = ref.many ? namesSchema.safeParse(value) : z.string().safeParse(value);

  if (!parsed.success) {
    return null;
  }

  return Array.isArray(parsed.data) ? parsed.data : [parsed.data];
};

export const resolveFieldRefs = <T extends RefField>(
  options: JsonObject,
  refs: ReadonlyMap<string, FieldRefOption>,
  fields: readonly T[],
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
      const found = findRef(fields, name);

      if (!found || !acceptsType(ref.types, found.type)) {
        const eligible = eligibleFields(ref.types, fields);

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

export const sanitizeFieldRefs = (
  options: JsonObject,
  refs: ReadonlyMap<string, FieldRefOption>,
  fields: readonly RefField[],
) => {
  const byId = new Map(fields.map((field) => [field.id, field]));

  const keeps = (ref: FieldRefOption, id: string) => {
    const field = byId.get(id);

    return field !== undefined && acceptsType(ref.types, field.type);
  };

  let dropped = false;

  const entries = Object.entries(options).flatMap<[string, JsonValue]>(([key, value]) => {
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

export const presentFieldRefs = (
  options: JsonObject,
  refs: ReadonlyMap<string, FieldRefOption>,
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
