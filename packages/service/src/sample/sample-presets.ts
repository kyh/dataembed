import type { FieldConfig, FieldType } from "@repo/contract/field/field-schema";
import { DEFAULT_CURRENCY } from "@repo/contract/field/select-options";
import { runInOrder } from "@repo/contract/run-in-order";
import { and, eq } from "@repo/db";
import type { DbExecutor, DbTransaction } from "@repo/db/drizzle-client";
import { fields as fieldTable, objects } from "@repo/db/drizzle-schema";
import type { SampleFieldDisplay } from "@repo/plugin-sdk/contributions/samples";

import type { DataSourceRow } from "../data-source/data-source-dto.ts";
import { loadFieldRowsByObject } from "../object/metadata.ts";
import type { RegisteredSample } from "../plugin/registry.ts";
import { getPluginRegistry } from "../plugin/registry.ts";
import { installSamplePlugin } from "../plugin/workspace-plugins.ts";
import { insertViewFromInput } from "../view/views.ts";

interface FieldDisplay {
  config: FieldConfig;
  type: FieldType;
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
    .from(objects)
    .where(and(eq(objects.workspaceId, source.workspaceId), eq(objects.dataSourceId, source.id)));

export const applyFieldDisplays = async (
  executor: DbExecutor,
  source: DataSourceRow,
  fields: Readonly<Record<string, SampleFieldDisplay>>,
) => {
  const sourceObjects = await objectsOf(executor, source);
  const byTable = new Map(sourceObjects.map((object) => [object.sourceTable, object]));

  const fieldsByObject = await loadFieldRowsByObject(
    executor,
    source.workspaceId,
    sourceObjects.map((object) => object.id),
  );

  await runInOrder(Object.entries(fields), async ([key, display]) => {
    const [table = "", column = ""] = key.split(".");
    const object = byTable.get(table);

    const row =
      object && fieldsByObject.get(object.id)?.find((field) => field.sourceColumn === column);

    if (row) {
      await executor.update(fieldTable).set(displayOf(display)).where(eq(fieldTable.id, row.id));
    }
  });
};

/** In the caller's transaction: every read and write goes through `executor`. */
export const applySamplePresets = async (
  executor: DbExecutor,
  source: DataSourceRow,
  sample: RegisteredSample,
) => {
  const { binding, declaration } = sample;
  const sourceObjects = await objectsOf(executor, source);
  const byTable = new Map(sourceObjects.map((object) => [object.sourceTable, object]));
  const declared = declaration.tables.flatMap((table) => byTable.get(table) ?? []);
  const ordered = [...declared, ...sourceObjects.filter((object) => !declared.includes(object))];
  const positions = sourceObjects.map((object) => object.position).toSorted((a, b) => a - b);

  await runInOrder(ordered.entries(), async ([index, object]) => {
    await executor
      .update(objects)
      .set({
        icon: binding.objects?.[object.sourceTable]?.icon ?? object.icon,
        position: positions[index] ?? object.position,
      })
      .where(eq(objects.id, object.id));
  });

  await applyFieldDisplays(executor, source, binding.fields ?? {});

  const presented = await loadFieldRowsByObject(
    executor,
    source.workspaceId,
    sourceObjects.map((object) => object.id),
  );

  await runInOrder(binding.views ?? [], async (view) => {
    const object = byTable.get(view.table);

    if (object) {
      await insertViewFromInput(
        executor,
        {
          fields: presented.get(object.id) ?? [],
          createdByUserId: null,
          object,
          workspaceId: source.workspaceId,
        },
        {
          name: view.name,
          options: view.options,
          type: view.type,
        },
      );
    }
  });

  if (binding.plugin !== undefined) {
    await installSamplePlugin(executor, source.workspaceId, binding.plugin);
  }
};

/**
 * Run by the sync whose transaction creates a source's first objects, in that transaction: the
 * sample gets its presets (icons, object order, field displays, views, its plugin); a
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
