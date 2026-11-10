import { nameKey } from "@repo/contract/workspace/display-name";
import { eq } from "@repo/db";
import { attribute, crmObject } from "@repo/db/drizzle-schema";

import type { DbExecutor } from "./db-executor";
import type { AttributeRow } from "./dto";

export type NewAttributeRow = Omit<typeof attribute.$inferInsert, "labelKey">;

type NewObjectRow = Omit<typeof crmObject.$inferInsert, "nameKey">;

/** A name is written with the key its unique index compares (`names.ts`). */
export const attributeLabelColumns = (label: string) => ({ label, labelKey: nameKey(label) });

export const objectNameColumns = (labelPlural: string) => ({
  labelPlural,
  nameKey: nameKey(labelPlural),
});

export const insertAttributeRows = async (
  executor: DbExecutor,
  rows: readonly NewAttributeRow[],
): Promise<AttributeRow[]> => {
  if (rows.length === 0) {
    return [];
  }
  return await executor
    .insert(attribute)
    .values(rows.map((row) => ({ ...row, ...attributeLabelColumns(row.label) })))
    .returning();
};

export const insertObjectRow = async (executor: DbExecutor, row: NewObjectRow) => {
  const [inserted] = await executor
    .insert(crmObject)
    .values({ ...row, ...objectNameColumns(row.labelPlural) })
    .returning();
  if (!inserted) {
    throw new Error("Inserting the object returned no row.");
  }
  return inserted;
};

export const nextPositionOf = (rows: readonly { position: number }[]) => {
  let last = -1;
  for (const row of rows) {
    last = Math.max(last, row.position);
  }
  return last + 1;
};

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
