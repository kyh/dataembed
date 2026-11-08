/**
 * How a sample's tables first look, once the sync made them objects: what its binding sets
 * (`SampleServerBinding`) — icons, the sidebar order its manifest declares, columns shown as
 * money, links or long text, select labels — and its views, which everyone sees. Each table leads
 * with its record name, ahead of its key: a uuid makes a poor first column, filter or sort. The
 * sync keeps these on later reads (option labels by value, a currency code), as it does a
 * person's edits.
 */
import type { AttributeConfig, AttributeType } from "@repo/contract/crm/attribute-schema";
import { DEFAULT_CURRENCY } from "@repo/contract/crm/select-options";
import { viewSharedConfigSchema } from "@repo/contract/crm/view-schema";
import type { SampleFieldDisplay } from "@repo/plugin-sdk/contributions/samples";
import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { attribute, crmObject } from "@repo/db/drizzle-schema";

import type { RegisteredSample } from "../plugins/registry";
import type { DbExecutor } from "./db-executor";
import type { AttributeRow, DataSourceRow, ObjectRow } from "./dto";
import { loadAttributeRowsByObject } from "./metadata";
import { insertViewFromInput } from "./views";

/** What an attribute shows as: its type and the config that goes with it. */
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

/** Shows columns of `source`'s tables (by `table.column`) as `fields` says. */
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

/** Moves each object's record-name attribute first, the others keeping their order after it. */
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

/** Applies `sample`'s presets to the objects of `source`, its sample data source, in one go. */
export const applySamplePresets = async (source: DataSourceRow, sample: RegisteredSample) => {
  const { binding, declaration } = sample;
  await db.transaction(async (tx) => {
    const objects = await objectsOf(tx, source);
    const byTable = new Map(objects.map((object) => [object.sourceTable, object]));
    const declared = declaration.tables.flatMap((table) => byTable.get(table) ?? []);
    const ordered = [...declared, ...objects.filter((object) => !declared.includes(object))];
    const positions = objects.map((object) => object.position).toSorted((a, b) => a - b);
    for (const [index, object] of ordered.entries()) {
      await tx
        .update(crmObject)
        .set({
          icon: binding.objects?.[object.sourceTable]?.icon ?? object.icon,
          position: positions[index] ?? object.position,
        })
        .where(eq(crmObject.id, object.id));
    }
    await applyFieldDisplays(tx, source, binding.fields ?? {});
    const presented = await loadAttributeRowsByObject(
      tx,
      source.organizationId,
      objects.map((object) => object.id),
    );
    await leadWithLabels(tx, objects, presented);
    for (const view of binding.views ?? []) {
      const object = byTable.get(view.table);
      if (object) {
        await insertViewFromInput(
          tx,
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
  });
};
