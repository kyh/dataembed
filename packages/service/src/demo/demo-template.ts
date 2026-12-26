import { and, eq } from "@repo/db";
import type { DbTransaction } from "@repo/db/drizzle-client";
import { objects } from "@repo/db/drizzle-schema";

import type { DataSourceRow } from "../data-source/data-source-dto.ts";
import { loadFieldRowsByObject } from "../object/metadata.ts";
import type { RegisteredDemo } from "../plugin/registry.ts";
import { getPluginRegistry } from "../plugin/registry.ts";
import { setupWorkspace } from "../workspace/workspace-context.ts";
import { applyWorkspaceDocument } from "../workspace/workspace-document.ts";
import { demoName } from "./demo-database.ts";

export const demoOfSource = (source: Pick<DataSourceRow, "schemas" | "workspaceId">) =>
  getPluginRegistry().demos.find(
    ({ declaration }) => demoName(source.workspaceId, declaration.id) === source.schemas[0],
  ) ?? null;

type DemoTemplate = RegisteredDemo["binding"]["template"];

const boundToSource = async (
  tx: DbTransaction,
  source: DataSourceRow,
  { bindings }: DemoTemplate,
) => {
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

/** A template, bound to the source's objects: `project` to the object of its `projects` table. */
export const installTemplateOn = async (
  tx: DbTransaction,
  source: DataSourceRow,
  template: DemoTemplate,
) => {
  await applyWorkspaceDocument(tx, setupWorkspace(source.workspaceId), {
    bindings: await boundToSource(tx, source, template),
    document: template.document,
  });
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
    await installTemplateOn(tx, source, demo.binding.template);
  }
};
