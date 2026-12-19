import { and, eq } from "@repo/db";
import type { DbTransaction } from "@repo/db/drizzle-client";
import { objects } from "@repo/db/drizzle-schema";

import type { DataSourceRow } from "../data-source/data-source-dto.ts";
import { loadFieldRowsByObject } from "../object/metadata.ts";
import { bindSlots } from "../plugin/bind-slots.ts";
import type { RegisteredDemo } from "../plugin/registry.ts";
import { getPluginRegistry } from "../plugin/registry.ts";
import { demoName } from "./demo-database.ts";
import { applyDemoDocument, demoDocumentOf } from "./demo-setup.ts";

export const demoOfSource = (source: Pick<DataSourceRow, "schemas" | "workspaceId">) =>
  getPluginRegistry().demos.find(
    ({ declaration }) => demoName(source.workspaceId, declaration.id) === source.schemas[0],
  ) ?? null;

const boundToSource = async (tx: DbTransaction, source: DataSourceRow, demo: RegisteredDemo) => {
  const sourceObjects = await tx
    .select()
    .from(objects)
    .where(and(eq(objects.workspaceId, source.workspaceId), eq(objects.dataSourceId, source.id)));

  const byTable = new Map(sourceObjects.map((object) => [object.sourceTable, object]));

  const fieldsByObject = await loadFieldRowsByObject(
    tx,
    source.workspaceId,
    sourceObjects.map((object) => object.id),
  );

  const { bindings } = demo.binding.template;

  return Object.fromEntries(
    Object.entries(bindings).map(([key, ref]) => {
      const [role = key, column] = key.split(".");
      const object = byTable.get(column === undefined ? ref : (bindings[role] ?? ""));

      if (column === undefined) {
        return [key, object?.id ?? ref];
      }

      const field = fieldsByObject.get(object?.id ?? "")?.find((row) => row.sourceColumn === ref);

      return [key, field?.id ?? ref];
    }),
  );
};

/** The demo's template, bound to the source's objects: `deal` to the object of its `deals` table. */
export const installDemoOn = async (
  tx: DbTransaction,
  source: DataSourceRow,
  demo: RegisteredDemo,
) => {
  const bound = await bindSlots(
    tx,
    source.workspaceId,
    demo.binding.template.document,
    await boundToSource(tx, source, demo),
  );

  await applyDemoDocument(tx, source.workspaceId, demoDocumentOf(bound));
};

/**
 * Run by the sync whose transaction creates a source's first objects, in that transaction: a demo
 * gets its template; a connected source gets nothing.
 */
export const prepareFirstObjects = async (tx: DbTransaction, source: DataSourceRow) => {
  if (source.demoBuiltAt === null) {
    return;
  }

  const demo = demoOfSource(source);

  if (demo) {
    await installDemoOn(tx, source, demo);
  }
};
