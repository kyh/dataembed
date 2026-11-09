// Opening an index checks no scope: a record's field names are part of reading or writing it, and
// presenters use the index only once the router answered the call.
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { crmObject } from "@repo/db/drizzle-schema";

import { toAttribute, toCrmObject } from "../crm/dto";
import { loadObjectSchema } from "../crm/metadata";

export interface ObjectIndex {
  attributes: readonly Attribute[];
  labelAttribute: Attribute | null;
  object: CrmObject;
  slugs: ReadonlyMap<string, string>;
}

export const openObjectIndex = async (
  organizationId: string,
  reference: string,
): Promise<ObjectIndex> => {
  const schema = await loadObjectSchema(db, organizationId, reference);
  const object = toCrmObject(schema.object, schema.dataSource);
  const attributes = schema.attributes.map((row) => toAttribute(row, object));
  return {
    attributes,
    labelAttribute:
      attributes.find((attribute) => attribute.id === object.labelAttributeId) ?? null,
    object,
    slugs: new Map(attributes.map((attribute) => [attribute.id, attribute.slug])),
  };
};

export const objectSlugs = async (organizationId: string): Promise<ReadonlyMap<string, string>> => {
  const rows = await db
    .select({ id: crmObject.id, slug: crmObject.slug })
    .from(crmObject)
    .where(eq(crmObject.organizationId, organizationId));
  return new Map(rows.map((row) => [row.id, row.slug]));
};
