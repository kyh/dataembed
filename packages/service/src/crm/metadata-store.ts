/** Low-level object and attribute row helpers shared by the metadata services, bootstrap and import. */
import { nameKey } from "@repo/contract/workspace/display-name";
import { and, eq } from "@repo/db";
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

export const insertAttributeRow = async (executor: DbExecutor, row: NewAttributeRow) => {
  const [inserted] = await insertAttributeRows(executor, [row]);
  if (!inserted) {
    throw new Error("Inserting the attribute returned no row.");
  }
  return inserted;
};

/** The position after the last of these rows' (0 when there are none). */
const nextPositionOf = (rows: readonly { position: number }[]) => {
  let last = -1;
  for (const row of rows) {
    last = Math.max(last, row.position);
  }
  return last + 1;
};

/** What the workspace's objects take: name keys (`nameKey`), slugs and the next position. */
export const objectNamesOf = async (executor: DbExecutor, organizationId: string) => {
  const rows = await executor
    .select({ nameKey: crmObject.nameKey, position: crmObject.position, slug: crmObject.slug })
    .from(crmObject)
    .where(eq(crmObject.organizationId, organizationId));
  return {
    nameKeys: new Set(rows.map((row) => row.nameKey)),
    nextPosition: nextPositionOf(rows),
    slugs: new Set(rows.map((row) => row.slug)),
  };
};

/** What an object's attributes take: label keys (`nameKey`), slugs and the next position. */
export const attributeNamesOf = async (
  executor: DbExecutor,
  organizationId: string,
  objectId: string,
) => {
  const rows = await executor
    .select({ labelKey: attribute.labelKey, position: attribute.position, slug: attribute.slug })
    .from(attribute)
    .where(and(eq(attribute.organizationId, organizationId), eq(attribute.objectId, objectId)));
  return {
    labelKeys: new Set(rows.map((row) => row.labelKey)),
    nextPosition: nextPositionOf(rows),
    slugs: new Set(rows.map((row) => row.slug)),
  };
};
