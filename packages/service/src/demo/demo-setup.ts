import { WORKSPACE_PLUGIN_LAYER_PATH } from "@repo/contract/plugin/workspace-plugin-schema";
import { runInOrder } from "@repo/contract/run-in-order";
import type { JsonObject } from "@repo/contract/value/value-schema";
import type { WorkspaceDocument } from "@repo/contract/workspace/workspace-document";
import { checkDemoDocument } from "@repo/contract/workspace/workspace-document";
import { and, eq } from "@repo/db";
import type { DbExecutor } from "@repo/db/drizzle-client";
import { fields as fieldTable, objects } from "@repo/db/drizzle-schema";

import { badRequest } from "../errors.ts";
import { shownField } from "../field/field-config.ts";
import { insertEveryoneLayer } from "../layer/layers.ts";
import { loadObjectSchema, resolveField } from "../object/metadata.ts";
import { pluginLayerTarget, workableManifest } from "../plugin/workspace-plugins.ts";
import { insertViewFromInput } from "../view/views.ts";
import type { DocumentSchemas } from "../workspace/document-schemas.ts";
import { loadDocumentSchemas } from "../workspace/document-schemas.ts";

type DemoDocument = Pick<WorkspaceDocument, "fields" | "objects" | "plugins" | "views">;

export const demoDocumentOf = (value: JsonObject) => {
  const checked = checkDemoDocument(value);

  if (!checked.ok) {
    throw badRequest(`The demo's document doesn't check: ${checked.message}`);
  }

  return checked.document;
};

const orderObjects = async (
  executor: DbExecutor,
  schemaOf: DocumentSchemas,
  listed: NonNullable<DemoDocument["objects"]>,
) => {
  const rows = listed.map(({ object }) => schemaOf(object).object);
  const positions = rows.map((row) => row.position).toSorted((a, b) => a - b);

  await runInOrder(listed.entries(), async ([index, { icon, object }]) => {
    const row = schemaOf(object).object;

    await executor
      .update(objects)
      .set({ icon, position: positions[index] ?? row.position })
      .where(and(eq(objects.workspaceId, row.workspaceId), eq(objects.id, row.id)));
  });
};

const displayFields = async (
  executor: DbExecutor,
  schemaOf: DocumentSchemas,
  listed: NonNullable<DemoDocument["fields"]>,
) => {
  await runInOrder(listed, async (entry) => {
    const schema = schemaOf(entry.object);
    const row = resolveField(schema.object.labelPlural, schema.fields, entry.field);

    if (row.missing) {
      throw badRequest(`${schema.object.labelPlural} has no field ${entry.field} to set up.`);
    }

    const shown = shownField(row, entry);

    if (shown.config === undefined && shown.type === undefined) {
      return;
    }

    await executor
      .update(fieldTable)
      .set({ config: shown.config, type: shown.type })
      .where(and(eq(fieldTable.workspaceId, row.workspaceId), eq(fieldTable.id, row.id)));
  });
};

/**
 * A demo's document, bound, in the transaction that creates the demo's objects: object icons and
 * order, field displays, views over them, then its plugins for everyone. Admin setup, as a sync's
 * is: no activity of its own.
 */
export const applyDemoDocument = async (
  executor: DbExecutor,
  workspaceId: string,
  document: DemoDocument,
) => {
  const schemaOf = await loadDocumentSchemas(executor, workspaceId, document);
  await orderObjects(executor, schemaOf, document.objects ?? []);
  await displayFields(executor, schemaOf, document.fields ?? []);

  await runInOrder(document.views ?? [], async (view) => {
    const { fields, object } = await loadObjectSchema(executor, workspaceId, view.object);

    await insertViewFromInput(executor, { createdByUserId: null, fields, object }, view);
  });

  await runInOrder(document.plugins ?? [], async (manifest) => {
    const { id, value } = workableManifest(manifest);

    await insertEveryoneLayer(executor, workspaceId, pluginLayerTarget(id), {
      [WORKSPACE_PLUGIN_LAYER_PATH]: value,
    });
  });
};
