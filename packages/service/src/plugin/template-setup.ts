import { fieldTypeSchema } from "@repo/contract/field/field-schema";
import type { TemplateSetup } from "@repo/contract/plugin/template-setup";
import { displayTypesOf } from "@repo/contract/plugin/template-setup";
import { runInOrder } from "@repo/contract/run-in-order";
import { and, eq } from "@repo/db";
import type { DbExecutor } from "@repo/db/drizzle-client";
import { fields as fieldTable, objects } from "@repo/db/drizzle-schema";

import { badRequest } from "../errors.ts";
import { nextFieldConfig, retypedFieldConfig } from "../field/field-config.ts";
import { loadObjectSchema, resolveField } from "../object/metadata.ts";
import { insertViewFromInput } from "../view/views.ts";

type Schema = Awaited<ReturnType<typeof loadObjectSchema>>;

const schemasOf = async (executor: DbExecutor, workspaceId: string, setup: TemplateSetup) => {
  const refs = new Set([
    ...(setup.objects ?? []).map(({ object }) => object),
    ...(setup.fields ?? []).map(({ object }) => object),
    ...(setup.views ?? []).map(({ object }) => object),
  ]);

  const loaded = await runInOrder([...refs], async (ref) => {
    const schema = await loadObjectSchema(executor, workspaceId, ref);

    return [ref, schema] as const;
  });

  return new Map<string, Schema>(loaded);
};

const schemaFor = (schemas: ReadonlyMap<string, Schema>, ref: string) => {
  const schema = schemas.get(ref);

  if (!schema) {
    throw new Error(`The setup's object ${ref} wasn't loaded.`);
  }

  return schema;
};

const orderObjects = async (
  executor: DbExecutor,
  schemas: ReadonlyMap<string, Schema>,
  listed: NonNullable<TemplateSetup["objects"]>,
) => {
  const rows = listed.map(({ object }) => schemaFor(schemas, object).object);
  const positions = rows.map((row) => row.position).toSorted((a, b) => a - b);

  await runInOrder(listed.entries(), async ([index, { icon, object }]) => {
    const row = schemaFor(schemas, object).object;

    await executor
      .update(objects)
      .set({ icon, position: positions[index] ?? row.position })
      .where(and(eq(objects.workspaceId, row.workspaceId), eq(objects.id, row.id)));
  });
};

const displayFields = async (
  executor: DbExecutor,
  schemas: ReadonlyMap<string, Schema>,
  listed: NonNullable<TemplateSetup["fields"]>,
) => {
  await runInOrder(listed, async ({ config, field, object, type }) => {
    const schema = schemaFor(schemas, object);
    const row = resolveField(schema.object.labelPlural, schema.fields, field);

    if (row.missing) {
      throw badRequest(`${schema.object.labelPlural} has no field ${field} to set up.`);
    }

    const current = fieldTypeSchema.parse(row.type);
    const shownAs = type ?? current;

    if (!displayTypesOf(current).includes(shownAs)) {
      throw badRequest(
        `${schema.object.labelPlural}.${row.slug} is ${current}: show it as ${displayTypesOf(current).join(" or ")}.`,
      );
    }

    await executor
      .update(fieldTable)
      .set({
        config:
          shownAs === current
            ? nextFieldConfig(row, config)
            : retypedFieldConfig(row, shownAs, config),
        type: shownAs,
      })
      .where(and(eq(fieldTable.workspaceId, row.workspaceId), eq(fieldTable.id, row.id)));
  });
};

/**
 * A template's setup, in the caller's transaction: object icons and order, field displays, then
 * views over them. Admin setup, as a sync's is: no activity of its own.
 */
export const applyTemplateSetup = async (
  executor: DbExecutor,
  workspaceId: string,
  setup: TemplateSetup,
) => {
  const schemas = await schemasOf(executor, workspaceId, setup);
  await orderObjects(executor, schemas, setup.objects ?? []);
  await displayFields(executor, schemas, setup.fields ?? []);
  const presented = await schemasOf(executor, workspaceId, { views: setup.views });

  await runInOrder(setup.views ?? [], async (view) => {
    const { fields, object } = schemaFor(presented, view.object);

    await insertViewFromInput(
      executor,
      { createdByUserId: null, fields, object, workspaceId },
      { name: view.name, options: view.options, type: view.type },
    );
  });
};
