/**
 * An object's attributes indexed for presenting records to agents: values keyed by slug, the
 * label attribute, reference targets by slug.
 *
 * Opening an index reads the object's metadata without the `schema:read` scope: a record's field
 * names are part of reading or writing it, which the router allows (`records:read` /
 * `records:write`). Presenters read it alongside the procedure's call, and only use it once the
 * call answered (or refused a record's values), so nothing of it reaches a caller the router
 * refused.
 */
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { crmObject } from "@repo/db/drizzle-schema";

import { toAttribute, toCrmObject } from "../crm/dto";
import { loadObjectSchema } from "../crm/metadata";

export interface ObjectIndex {
  attributes: readonly Attribute[];
  /** The attribute whose value names a record, if any. */
  labelAttribute: Attribute | null;
  object: CrmObject;
  /** Each attribute's slug by id. */
  slugs: ReadonlyMap<string, string>;
}

/** The index of one object (by id or slug, in any case) of the workspace; NOT_FOUND otherwise. */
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

/** Every object's slug by id, for naming what references point at. */
export const objectSlugs = async (organizationId: string): Promise<ReadonlyMap<string, string>> => {
  const rows = await db
    .select({ id: crmObject.id, slug: crmObject.slug })
    .from(crmObject)
    .where(eq(crmObject.organizationId, organizationId));
  return new Map(rows.map((row) => [row.id, row.slug]));
};
