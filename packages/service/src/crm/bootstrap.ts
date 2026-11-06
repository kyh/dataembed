/**
 * Workspace bootstrap: a workspace is set up when it is created (`createWorkspace`), in the
 * transaction that creates it. It gets its managed data source (a `ws_…` schema in our database)
 * and every bundled template's objects (crm-starter's Companies, People and Deals) as real tables
 * with their views; plugins and the model provider start at their defaults (no rows). The managed
 * source's and objects' rows commit with the workspace or not at all. The schema's DDL runs on the
 * managed source's own connections, so a creation that fails drops the schema again. The
 * templates' sample records are inserted once the workspace has committed (`seedWorkspace`),
 * straight through the managed source's writer, without timeline events or plugin announcements.
 */
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { viewSharedConfigSchema } from "@repo/contract/crm/view-schema";
import { nameKey } from "@repo/contract/workspace/display-name";
import { dataSource } from "@repo/db/drizzle-schema";
import type { TemplateObject, TemplateRow } from "@repo/plugin-sdk/contributions/templates";

import { managedSchemaManager, managedSchemaName } from "../datasource/managed/schema-manager";
import type { PluginRegistry } from "../plugins/registry";
import { registryOf } from "../plugins/registry";
import type { DbExecutor, DbTransaction } from "./db-executor";
import type { AttributeRow, DataSourceRow, ObjectRow } from "./dto";
import { withClientErrors } from "./errors";
import type { ManagedAttributeSpec } from "./managed-objects";
import { createManagedObject } from "./managed-objects";
import { bindingOf } from "./metadata";
import { openSource } from "./sources";
import type { RegisteredTemplate } from "./templates";
import { insertViewFromInput } from "./views";

const MANAGED_SOURCE_NAME = "Workspace database";

/** The workspace's managed data source, if it has been created. */
export const findManagedSource = async (
  executor: DbExecutor,
  organizationId: string,
): Promise<DataSourceRow | null> =>
  (await executor.query.dataSource.findFirst({ where: { kind: "managed", organizationId } })) ??
  null;

const createManagedSource = async (tx: DbTransaction, organizationId: string) => {
  const schema = managedSchemaName(organizationId);
  await withClientErrors(() => managedSchemaManager.ensureSchema(schema));
  const [source] = await tx
    .insert(dataSource)
    .values({
      accessMode: "read_write",
      connection: { schema },
      kind: "managed",
      name: MANAGED_SOURCE_NAME,
      nameKey: nameKey(MANAGED_SOURCE_NAME),
      organizationId,
      schemas: [schema],
    })
    .returning();
  if (!source) {
    throw new Error("Inserting the managed data source returned no row.");
  }
  return source;
};

interface MadeObject {
  attributes: AttributeRow[];
  object: ObjectRow;
}

/** A template as bootstrap applied it: its objects as made, by slug. */
export interface AppliedTemplate {
  objects: ReadonlyMap<string, MadeObject>;
  template: RegisteredTemplate;
}

/** What a new workspace's bootstrap made: its managed source and each template's objects. */
export interface BootstrappedWorkspace {
  source: DataSourceRow;
  templates: readonly AppliedTemplate[];
}

/** A template object's fields as managed attributes; a reference points at an object made before. */
const attributeSpecs = (
  object: TemplateObject,
  made: ReadonlyMap<string, MadeObject>,
): ManagedAttributeSpec[] =>
  object.fields.map((field) =>
    field.type === "record_reference"
      ? {
          description: field.description,
          label: field.label,
          referenceTo: made.get(field.references)?.object,
          slug: field.slug,
          type: field.type,
        }
      : field,
  );

/** Makes a template's objects in order, each with its "All …" table and the template's views. */
const applyTemplate = async (
  tx: DbTransaction,
  source: DataSourceRow,
  template: RegisteredTemplate,
): Promise<AppliedTemplate> => {
  const objects = new Map<string, MadeObject>();
  for (const spec of template.objects) {
    const made = await createManagedObject(tx, {
      attributes: attributeSpecs(spec, objects),
      createdBy: null,
      description: spec.description,
      icon: spec.icon,
      labelPlural: spec.labelPlural,
      labelSingular: spec.labelSingular,
      slug: spec.slug,
      source,
    });
    for (const view of spec.views ?? []) {
      await insertViewFromInput(
        tx,
        {
          attributes: made.attributes,
          createdBy: null,
          object: made.object,
          organizationId: source.organizationId,
          ownerUserId: null,
        },
        {
          config: view.config && viewSharedConfigSchema.parse(view.config),
          name: view.name,
          options: view.options,
          type: view.type,
        },
      );
    }
    objects.set(spec.slug, made);
  }
  return { objects, template };
};

/**
 * Sets up a new workspace in `tx`, the transaction creating it: its managed source (the schema's
 * DDL runs on the managed source's own connections), then every template's objects with their
 * views, in bundled order. Reads the bound bodies (`registry.templates`), never the manifests.
 */
export const bootstrapWorkspace = async (
  tx: DbTransaction,
  organizationId: string,
  options: { registry?: PluginRegistry } = {},
): Promise<BootstrappedWorkspace> => {
  const source = await createManagedSource(tx, organizationId);
  const templates: AppliedTemplate[] = [];
  for (const template of registryOf(options).templates) {
    templates.push(await applyTemplate(tx, source, template));
  }
  return { source, templates };
};

const DAY_MS = 86_400_000;

/** The day `offsetDays` from today, as `YYYY-MM-DD`. */
const isoDay = (offsetDays: number) =>
  new Date(Date.now() + offsetDays * DAY_MS).toISOString().slice(0, 10);

/** A row's values by field slug: its values, its dates from today, its refs as the rows' ids. */
const valuesOf = (
  spec: TemplateObject,
  row: TemplateRow,
  idsByKey: ReadonlyMap<string, ReadonlyMap<string, string>>,
) => ({
  ...row.values,
  ...Object.fromEntries(
    Object.entries(row.dates ?? {}).map(([slug, days]) => [slug, isoDay(days)]),
  ),
  ...Object.fromEntries(
    spec.fields.flatMap((field) => {
      const key = row.refs?.[field.slug];
      return field.type === "record_reference" && key !== undefined
        ? [[field.slug, idsByKey.get(field.references)?.get(key) ?? null]]
        : [];
    }),
  ),
});

/** Inserts a template's sample rows, object by object, one insert each, references by row key. */
const seedTemplate = async (source: DataSourceRow, { objects, template }: AppliedTemplate) => {
  const { writer } = openSource(source);
  /** Each object's inserted rows' ids, by row key. */
  const idsByKey = new Map<string, ReadonlyMap<string, string>>();
  for (const spec of template.objects) {
    const made = objects.get(spec.slug);
    const rows = spec.rows ?? [];
    if (!made || rows.length === 0) {
      continue;
    }
    const columnRows = rows.map((row) => {
      const values = valuesOf(spec, row, idsByKey);
      const columns: Record<string, JsonValue> = {};
      for (const attribute of made.attributes) {
        const value = values[attribute.slug];
        if (attribute.columnName && value !== undefined) {
          columns[attribute.columnName] = value;
        }
      }
      return columns;
    });
    // Sample rows record no intent: nothing is booked for them.
    const { written } = await writer.insert(
      bindingOf(source, made.object, made.attributes),
      columnRows,
      () => Promise.resolve(null),
    );
    idsByKey.set(
      spec.slug,
      new Map(
        rows.flatMap((row, index) => {
          const id = written[index]?.row.id ?? null;
          return row.key === undefined || id === null ? [] : [[row.key, id] as const];
        }),
      ),
    );
  }
};

/**
 * Inserts a new workspace's sample records once it has committed. A failure is logged: sample
 * rows are a convenience, and the workspace is usable without them.
 */
export const seedWorkspace = async ({ source, templates }: BootstrappedWorkspace) => {
  for (const applied of templates) {
    try {
      await seedTemplate(source, applied);
    } catch (error) {
      console.error(`[crm] seeding the ${applied.template.id} samples failed`, error);
    }
  }
};
