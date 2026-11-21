import type { AttributeConfig, AttributeType } from "@repo/contract/crm/attribute-schema";
import { DEFAULT_CURRENCY } from "@repo/contract/crm/select-options";
import type { SampleFieldDisplay } from "@repo/plugin-sdk/contributions/samples";
import { and, eq } from "@repo/db";
import { attribute, crmObject } from "@repo/db/drizzle-schema";

import type { RegisteredSample } from "../plugin/registry";
import { getPluginRegistry } from "../plugin/registry";
import type { DbExecutor, DbTransaction } from "../crm/db-executor";
import type { DataSourceRow } from "../crm/dto";
import { loadAttributeRowsByObject } from "../crm/metadata";
import { insertViewFromInput } from "../view/views";

interface FieldDisplay {
  config: AttributeConfig;
  type: AttributeType;
}

const displayOf = (display: SampleFieldDisplay) => {
  switch (display.type) {
    case "currency": {
      return { config: { currency: DEFAULT_CURRENCY }, type: "currency" } satisfies FieldDisplay;
    }

    case "select": {
      return { config: { options: [...display.options] }, type: "select" } satisfies FieldDisplay;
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
 * sample gets its presets (icons, object order, field displays, views); a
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
