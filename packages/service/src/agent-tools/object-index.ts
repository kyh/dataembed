import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { crmObject } from "@repo/db/drizzle-schema";

import { toObjectSchema } from "../crm/dto";
import { loadObjectSchema } from "../crm/metadata";

export interface ObjectIndex {
  attributes: readonly Attribute[];
  labelAttribute: Attribute | null;
  object: CrmObject;
  slugs: ReadonlyMap<string, string>;
}

export const openObjectIndex = async (organizationId: string, reference: string) => {
  const { attributes, object } = toObjectSchema(
    await loadObjectSchema(db, organizationId, reference),
  );

  return {
    attributes,
    labelAttribute:
      attributes.find((attribute) => attribute.id === object.labelAttributeId) ?? null,
    object,
    slugs: new Map(attributes.map((attribute) => [attribute.id, attribute.slug])),
  } satisfies ObjectIndex;
};

export const objectSlugs = async (organizationId: string) => {
  const rows = await db
    .select({ id: crmObject.id, slug: crmObject.slug })
    .from(crmObject)
    .where(eq(crmObject.organizationId, organizationId));

  return new Map(rows.map((row) => [row.id, row.slug])) satisfies ReadonlyMap<string, string>;
};
