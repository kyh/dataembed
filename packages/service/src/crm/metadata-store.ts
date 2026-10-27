/** Low-level object and attribute row helpers shared by the metadata services, bootstrap and import. */
import { nameKey } from "@repo/contract/workspace/display-name";
import { and, eq, max } from "@repo/db";
import { attribute, crmObject } from "@repo/db/drizzle-schema";

import type { DbExecutor } from "./db-executor";
import type { AttributeRow } from "./dto";

/** A new attribute row: its label's key (`label_key`, see `names.ts`) is derived from its label. */
export type NewAttributeRow = Omit<typeof attribute.$inferInsert, "labelKey">;

/** A new object row: its name's key (`name_key`, see `names.ts`) is derived from its plural label. */
type NewObjectRow = Omit<typeof crmObject.$inferInsert, "nameKey">;

export const insertAttributeRows = async (
  executor: DbExecutor,
  rows: readonly NewAttributeRow[],
): Promise<AttributeRow[]> => {
  if (rows.length === 0) {
    return [];
  }
  return await executor
    .insert(attribute)
    .values(rows.map((row) => ({ ...row, labelKey: nameKey(row.label) })))
    .returning();
};

/** Inserts an object row (its name's key derived) and returns it. */
export const insertObjectRow = async (executor: DbExecutor, row: NewObjectRow) => {
  const [inserted] = await executor
    .insert(crmObject)
    .values({ ...row, nameKey: nameKey(row.labelPlural) })
    .returning();
  if (!inserted) {
    throw new Error("Inserting the object returned no row.");
  }
  return inserted;
};

/** Name keys (`nameKey`) of the workspace's objects. */
export const objectNameKeysOf = async (executor: DbExecutor, organizationId: string) => {
  const rows = await executor
    .select({ nameKey: crmObject.nameKey })
    .from(crmObject)
    .where(eq(crmObject.organizationId, organizationId));
  return new Set(rows.map((row) => row.nameKey));
};

/** Label keys (`nameKey`) of an object's attributes. */
export const attributeLabelKeysOf = async (
  executor: DbExecutor,
  organizationId: string,
  objectId: string,
) => {
  const rows = await executor
    .select({ labelKey: attribute.labelKey })
    .from(attribute)
    .where(and(eq(attribute.organizationId, organizationId), eq(attribute.objectId, objectId)));
  return new Set(rows.map((row) => row.labelKey));
};

export const insertAttributeRow = async (executor: DbExecutor, row: NewAttributeRow) => {
  const [inserted] = await insertAttributeRows(executor, [row]);
  if (!inserted) {
    throw new Error("Inserting the attribute returned no row.");
  }
  return inserted;
};

/** Slugs already used by an object's attributes. */
export const attributeSlugsOf = async (
  executor: DbExecutor,
  organizationId: string,
  objectId: string,
) => {
  const rows = await executor
    .select({ slug: attribute.slug })
    .from(attribute)
    .where(and(eq(attribute.organizationId, organizationId), eq(attribute.objectId, objectId)));
  return new Set(rows.map((row) => row.slug));
};

/** The position after an object's last attribute. */
export const nextAttributePosition = async (
  executor: DbExecutor,
  organizationId: string,
  objectId: string,
) => {
  const [row] = await executor
    .select({ position: max(attribute.position) })
    .from(attribute)
    .where(and(eq(attribute.organizationId, organizationId), eq(attribute.objectId, objectId)));
  return (row?.position ?? -1) + 1;
};

/** Slugs already used by the workspace's objects. */
export const objectSlugsOf = async (executor: DbExecutor, organizationId: string) => {
  const rows = await executor
    .select({ slug: crmObject.slug })
    .from(crmObject)
    .where(eq(crmObject.organizationId, organizationId));
  return new Set(rows.map((row) => row.slug));
};

/** The position after the workspace's last object. */
export const nextObjectPosition = async (executor: DbExecutor, organizationId: string) => {
  const [row] = await executor
    .select({ position: max(crmObject.position) })
    .from(crmObject)
    .where(eq(crmObject.organizationId, organizationId));
  return (row?.position ?? -1) + 1;
};
