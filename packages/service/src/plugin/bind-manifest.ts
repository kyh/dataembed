import type { Slot } from "@repo/contract/plugin/template-slots";
import { mapSlots, slotRoleOf } from "@repo/contract/plugin/template-slots";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { jsonObjectSchema } from "@repo/contract/value/value-schema";
import type { DbExecutor } from "@repo/db/drizzle-client";

import { badRequest } from "../errors.ts";
import { loadObjectSchema, resolveField } from "../object/metadata.ts";

type ObjectSchema = Awaited<ReturnType<typeof loadObjectSchema>>;

const resolveSlot = (
  slot: Slot | null,
  objects: ReadonlyMap<string, ObjectSchema>,
  refs: ReadonlyMap<string, string>,
) => {
  if (!slot) {
    throw badRequest("Use {$object: role} or {$field: role.field} with optional field types.");
  }

  const role = slotRoleOf(slot);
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

export const bindManifest = async (
  executor: DbExecutor,
  workspaceId: string,
  manifest: JsonObject,
  bindings: Readonly<Record<string, string>>,
) => {
  const objects = new Map<string, ObjectSchema>();
  const refs = new Map(Object.entries(bindings));
  const roles = [...refs.keys()].filter((key) => !key.includes("."));

  if (roles.length > 20) {
    throw badRequest("Map at most 20 objects per plugin.");
  }

  await Promise.all(
    roles.map(async (role) => {
      const schema = await loadObjectSchema(executor, workspaceId, refs.get(role) ?? "");

      if (schema.object.missing || schema.object.hidden) {
        throw badRequest(`Choose a visible object for ${role}.`);
      }

      objects.set(role, schema);
    }),
  );

  return jsonObjectSchema.parse(mapSlots(manifest, (slot) => resolveSlot(slot, objects, refs)));
};
