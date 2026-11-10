// A uuid makes a poor first column, filter or sort, so each table leads with its record name.
import type { AttributeConfig, AttributeType } from "@repo/contract/crm/attribute-schema";
import { DEFAULT_CURRENCY } from "@repo/contract/crm/select-options";
import { viewSharedConfigSchema } from "@repo/contract/crm/view-schema";
import type { SampleFieldDisplay } from "@repo/plugin-sdk/contributions/samples";
import { and, eq } from "@repo/db";
import { attribute, crmObject } from "@repo/db/drizzle-schema";

import type { RegisteredSample } from "../plugins/registry";
import { getPluginRegistry } from "../plugins/registry";
import type { DbExecutor, DbTransaction } from "./db-executor";
import type { AttributeRow, DataSourceRow, ObjectRow } from "./dto";
import { loadAttributeRowsByObject } from "./metadata";
import { insertViewFromInput } from "./views";

interface FieldDisplay {
  config: AttributeConfig;
  type: AttributeType;
}

const displayOf = (display: SampleFieldDisplay): FieldDisplay => {
  switch (display.type) {
    case "currency": {
      return { config: { currency: DEFAULT_CURRENCY }, type: "currency" };
    }
    case "select": {
      return { config: { options: [...display.options] }, type: "select" };
    }
    default: {
      return { config: {}, type: display.type };
    }
  }
};

const objectsOf = (executor: DbExecutor, source: DataSourceRow) =>
  executor
    .select()
    .from(crmObject)
    .where(
      and(
        eq(crmObject.organizationId, source.organizationId),
        eq(crmObject.dataSourceId, source.id),
      ),
    );

export const applyFieldDisplays = async (
  executor: DbExecutor,
  source: DataSourceRow,
  fields: Readonly<Record<string, SampleFieldDisplay>>,
) => {
  const objects = await objectsOf(executor, source);
  const byTable = new Map(objects.map((object) => [object.sourceTable, object]));
  const attributes = await loadAttributeRowsByObject(
    executor,
    source.organizationId,
    objects.map((object) => object.id),
  );
  for (const [key, display] of Object.entries(fields)) {
    const [table = "", column = ""] = key.split(".");
    const object = byTable.get(table);
    const row = object && attributes.get(object.id)?.find((field) => field.columnName === column);
    if (row) {
      await executor.update(attribute).set(displayOf(display)).where(eq(attribute.id, row.id));
    }
  }
};

const leadWithLabels = async (
  executor: DbExecutor,
  objects: readonly ObjectRow[],
  attributesByObject: ReadonlyMap<string, readonly AttributeRow[]>,
) => {
  for (const object of objects) {
    const attributes = attributesByObject.get(object.id) ?? [];
    const label = attributes.find((row) => row.id === object.labelAttributeId);
    if (!label) {
      continue;
    }
    const ordered = [label, ...attributes.filter((row) => row.id !== label.id)];
    for (const [position, row] of ordered.entries()) {
      if (row.position !== position) {
        await executor.update(attribute).set({ position }).where(eq(attribute.id, row.id));
      }
    }
  }
};

/** In the caller's transaction: every read and write goes through `executor`. */
export const applySamplePresets = async (
  executor: DbExecutor,
  source: DataSourceRow,
  sample: RegisteredSample,
) => {
  const { binding, declaration } = sample;
  const objects = await objectsOf(executor, source);
  const byTable = new Map(objects.map((object) => [object.sourceTable, object]));
  const declared = declaration.tables.flatMap((table) => byTable.get(table) ?? []);
  const ordered = [...declared, ...objects.filter((object) => !declared.includes(object))];
  const positions = objects.map((object) => object.position).toSorted((a, b) => a - b);
  for (const [index, object] of ordered.entries()) {
    await executor
      .update(crmObject)
      .set({
        icon: binding.objects?.[object.sourceTable]?.icon ?? object.icon,
        position: positions[index] ?? object.position,
      })
      .where(eq(crmObject.id, object.id));
  }
  await applyFieldDisplays(executor, source, binding.fields ?? {});
  const presented = await loadAttributeRowsByObject(
    executor,
    source.organizationId,
    objects.map((object) => object.id),
  );
  await leadWithLabels(executor, objects, presented);
  for (const view of binding.views ?? []) {
    const object = byTable.get(view.table);
    if (object) {
      await insertViewFromInput(
        executor,
        {
          attributes: presented.get(object.id) ?? [],
          createdBy: null,
          object,
          organizationId: source.organizationId,
        },
        {
          config: view.config && viewSharedConfigSchema.parse(view.config),
          name: view.name,
          options: view.options,
          type: view.type,
        },
      );
    }
  }
};

/**
 * Run by the sync whose transaction creates a source's first objects, in that transaction: the
 * sample gets its presets (icons, object order, field displays, label-first fields, views); a
 * connected source gets nothing.
 */
export const prepareFirstObjects = async (tx: DbTransaction, source: DataSourceRow) => {
  if (source.sampleBuiltAt === null) {
    return;
  }
  const [sample] = getPluginRegistry().samples;
  if (sample) {
    await applySamplePresets(tx, source, sample);
  }
};
