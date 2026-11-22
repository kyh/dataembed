import { nameKey } from "@repo/contract/workspace/display-name";
import { eq } from "@repo/db";
import { fields, objects } from "@repo/db/drizzle-schema";

import type { DbExecutor } from "@repo/db/drizzle-client";

type NewFieldRow = Omit<typeof fields.$inferInsert, "labelKey">;

type NewObjectRow = Omit<typeof objects.$inferInsert, "labelPluralKey">;

/** A name is written with the key its unique index compares (`names.ts`). */
export const fieldLabelColumns = (label: string) => ({ label, labelKey: nameKey(label) });

export const objectNameColumns = (labelPlural: string) => ({
  labelPlural,
  labelPluralKey: nameKey(labelPlural),
});

export const insertFieldRows = async (executor: DbExecutor, rows: readonly NewFieldRow[]) => {
  if (rows.length === 0) {
    return [];
  }

  return await executor
    .insert(fields)
    .values(rows.map((row) => ({ ...row, ...fieldLabelColumns(row.label) })))
    .returning();
};

export const insertObjectRow = async (executor: DbExecutor, row: NewObjectRow) => {
  const [inserted] = await executor
    .insert(objects)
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

export const objectNamesOf = async (executor: DbExecutor, workspaceId: string) => {
  const rows = await executor
    .select({
      labelPluralKey: objects.labelPluralKey,
      position: objects.position,
      slug: objects.slug,
    })
    .from(objects)
    .where(eq(objects.workspaceId, workspaceId));

  return {
    labelPluralKeys: new Set(rows.map((row) => row.labelPluralKey)),
    nextPosition: nextPositionOf(rows),
    slugs: new Set(rows.map((row) => row.slug)),
  };
};
