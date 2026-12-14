import { fieldTypeSchema } from "@repo/contract/field/field-schema";
import type { JsonObject, JsonValue } from "@repo/contract/value/value-schema";
import { isJsonObject, jsonObjectSchema } from "@repo/contract/value/value-schema";
import { db } from "@repo/db/drizzle-client";
import { z } from "zod";

import { badRequest } from "../errors.ts";
import { loadObjectSchema, resolveField } from "../object/metadata.ts";

const slotSchema = z.union([
  z.strictObject({ $object: z.string().regex(/^[a-z][\w-]*$/u) }),
  z.strictObject({
    $field: z.string().regex(/^[a-z][\w-]*\.[a-z][\w-]*$/u),
    types: z.array(fieldTypeSchema).min(1).optional(),
  }),
]);

/** Only whole JSON values are slots. SQL, markup and instructions stay literal. */
export const bindManifest = async (
  workspaceId: string,
  manifest: JsonObject,
  bindings: Record<string, string>,
) => {
  const objects = new Map<string, Awaited<ReturnType<typeof loadObjectSchema>>>();
  const refs = new Map(Object.entries(bindings));
  const roles = [...refs.keys()].filter((key) => !key.includes("."));

  if (roles.length > 20) {
    throw badRequest("Map at most 20 objects per plugin.");
  }

  await Promise.all(
    roles.map(async (role) => {
      const schema = await loadObjectSchema(db, workspaceId, refs.get(role) ?? "");

      if (schema.object.missing || schema.object.hidden) {
        throw badRequest(`Choose a visible object for ${role}.`);
      }

      objects.set(role, schema);
    }),
  );

  const resolve: (value: JsonValue) => JsonValue = (value) => {
    if (Array.isArray(value)) {
      return value.map(resolve);
    }

    if (!isJsonObject(value)) {
      return value;
    }

    if (!("$object" in value || "$field" in value)) {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolve(item)]));
    }

    const slot = slotSchema.safeParse(value).data;

    if (!slot) {
      throw badRequest("Use {$object: role} or {$field: role.field} with optional field types.");
    }

    const role = "$object" in slot ? slot.$object : slot.$field.slice(0, slot.$field.indexOf("."));
    const schema = objects.get(role);

    if (!schema) {
      throw badRequest(`Map ${role} to an object.`);
    }

    if ("$object" in slot) {
      return schema.object.slug;
    }

    const ref = refs.get(slot.$field);

    if (ref === undefined) {
      throw badRequest(`Map ${slot.$field} to a field of ${schema.object.slug}.`);
    }

    const field = resolveField(schema.object.labelPlural, schema.fields, ref);

    if (
      field.missing ||
      field.hidden ||
      (slot.types && !slot.types.some((type) => type === field.type))
    ) {
      throw badRequest(
        `Map ${slot.$field} to a visible field of ${schema.object.slug}${slot.types ? ` of type ${slot.types.join(" or ")}` : ""}.`,
      );
    }

    return field.slug;
  };

  return jsonObjectSchema.parse(resolve(manifest));
};
