import type { Field } from "@repo/contract/field/field-schema";
import type { DataObject } from "@repo/contract/object/object-schema";
import { and, eq, inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { fields as fieldTable, objects } from "@repo/db/drizzle-schema";

import { loadObjectSchema } from "../object/metadata.ts";
import { toObjectSchema } from "../object/object-dto.ts";

export interface ObjectIndex {
  fields: readonly Field[];
  labelField: Field | null;
  object: DataObject;
  slugs: ReadonlyMap<string, string>;
}

export const openObjectIndex = async (workspaceId: string, reference: string) => {
  const { fields, object } = toObjectSchema(await loadObjectSchema(db, workspaceId, reference));

  return {
    fields,
    labelField: fields.find((field) => field.id === object.labelFieldId) ?? null,
    object,
    slugs: new Map(fields.map((field) => [field.id, field.slug])),
  } satisfies ObjectIndex;
};

export const objectSlugs = async (workspaceId: string) => {
  const rows = await db
    .select({ id: objects.id, slug: objects.slug })
    .from(objects)
    .where(eq(objects.workspaceId, workspaceId));

  return new Map(rows.map((row) => [row.id, row.slug])) satisfies ReadonlyMap<string, string>;
};

export const fieldSlugs = async (workspaceId: string, ids: readonly string[]) => {
  const rows = await db
    .select({ id: fieldTable.id, slug: fieldTable.slug })
    .from(fieldTable)
    .where(and(eq(fieldTable.workspaceId, workspaceId), inArray(fieldTable.id, ids)));

  return new Map(rows.map((row) => [row.id, row.slug])) satisfies ReadonlyMap<string, string>;
};
