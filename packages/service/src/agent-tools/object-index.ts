import type { Attribute } from "@repo/contract/field/field-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { objects } from "@repo/db/drizzle-schema";

import { toObjectSchema } from "../object/object-dto";
import { loadObjectSchema } from "../object/metadata";

export interface ObjectIndex {
  attributes: readonly Attribute[];
  labelAttribute: Attribute | null;
  object: CrmObject;
  slugs: ReadonlyMap<string, string>;
}

export const openObjectIndex = async (workspaceId: string, reference: string) => {
  const { attributes, object } = toObjectSchema(await loadObjectSchema(db, workspaceId, reference));

  return {
    attributes,
    labelAttribute:
      attributes.find((attribute) => attribute.id === object.labelAttributeId) ?? null,
    object,
    slugs: new Map(attributes.map((attribute) => [attribute.id, attribute.slug])),
  } satisfies ObjectIndex;
};

export const objectSlugs = async (workspaceId: string) => {
  const rows = await db
    .select({ id: objects.id, slug: objects.slug })
    .from(objects)
    .where(eq(objects.workspaceId, workspaceId));

  return new Map(rows.map((row) => [row.id, row.slug])) satisfies ReadonlyMap<string, string>;
};
