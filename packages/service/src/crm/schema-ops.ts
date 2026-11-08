/**
 * Schema changes (`schema.preview`, `schema.change`): columns added to an object's table, or a new
 * table in a data source, compiled by `datasource/postgres/ddl.ts`. Applying runs the change in
 * the source, then syncs the source (`syncDataSource`), so each column becomes a field and a new
 * table an object with its default view; those then take the types, settings and names asked
 * for. Only a source whose access is `schema_write` takes changes. Each is logged as
 * `schema_changed`, which nothing undoes.
 */
import type { AttributeConfig } from "@repo/contract/crm/attribute-schema";
import type {
  NewColumn,
  SchemaChangeResult,
  SchemaChangeInput,
  SchemaPreview,
  SchemaTarget,
} from "@repo/contract/schema/schema-op-schema";
import { NEW_TABLE_COLUMNS } from "@repo/contract/schema/schema-op-schema";
import { humanize } from "@repo/contract/text";
import { nameKey } from "@repo/contract/workspace/display-name";
import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { activity, attribute, crmObject, view } from "@repo/db/drizzle-schema";
import postgres from "postgres";

import type { DdlColumn, DdlTable } from "../datasource/postgres/ddl";
import {
  addColumnsStatements,
  createTableStatements,
  isKeySourceType,
} from "../datasource/postgres/ddl";
import { causesOf } from "../datasource/postgres/driver-error";
import type { SqlQuery } from "../datasource/postgres/sql";
import { isPluginEnabled } from "../plugins/installation-store";
import { registeredFieldType } from "../plugins/registry";
import type { WorkspaceContext } from "../workspace/workspace-context";
import type { AttributeRow, DataSourceRow, ObjectRow } from "./dto";
import { toAttribute, toCrmObject } from "./dto";
import { badRequest, conflict, forbidden } from "./errors";
import type { RegisteredFieldType } from "./field-types";
import { parseAttributeConfig } from "./field-types";
import {
  loadAttributeRows,
  loadObjectSchema,
  requireDataSourceRef,
  requireObjectRow,
} from "./metadata";
import { fieldLabelTaken, objectNameTaken, storableLabel } from "./names";
import { singularize } from "./slugs";
import { openSource } from "./sources";
import { syncDataSource } from "./table-sync";

/** A column to add, checked: its field type, settings and name, and the column to make. */
interface PlannedColumn {
  config: AttributeConfig;
  ddl: DdlColumn;
  definition: RegisteredFieldType;
  /** The field's name when one was asked for; else the sync's, from the column's name. */
  label: string | null;
  name: string;
}

/** A change, checked and compiled: what it runs, and what to finish once the sync read it. */
interface Plan {
  columns: PlannedColumn[];
  /** The object's name asked for a new table. */
  label: string | null;
  /** Why it can't be applied (the source's access), or null. */
  refusal: string | null;
  source: DataSourceRow;
  statements: SqlQuery[];
  summary: string;
  table: DdlTable;
}

/** A field type a person may add a column of; BAD_REQUEST otherwise. */
const offeredFieldType = async (organizationId: string, type: string) => {
  const definition = registeredFieldType(type);
  if (!definition?.offered) {
    throw badRequest(`"${type}" isn't a field type a column can be added as.`);
  }
  if (!(definition.core || (await isPluginEnabled(organizationId, definition.pluginId)))) {
    throw badRequest(
      `Turn on the ${definition.pluginName} plugin to add ${definition.label} fields.`,
    );
  }
  return definition;
};

/**
 * The foreign key a reference column is: to the target object's single key column, in the same
 * data source, of a key type a reference may point at.
 */
const referenceColumn = async (
  workspace: WorkspaceContext,
  source: DataSourceRow,
  name: string,
  targetRef: string,
): Promise<DdlColumn> => {
  const target = await requireObjectRow(db, workspace.organizationId, targetRef);
  if (target.dataSourceId !== source.id) {
    throw badRequest(
      `${target.labelPlural} is in another data source: a reference points at an object of its own data source.`,
    );
  }
  const [keyColumn, ...more] = target.primaryKey ?? [];
  if (keyColumn === undefined || more.length > 0) {
    throw badRequest(
      `${target.labelPlural} needs a key of one column for a reference to point at it.`,
    );
  }
  const attributes = await loadAttributeRows(db, workspace.organizationId, target.id);
  const key = attributes.find((row) => row.columnName === keyColumn);
  if (!key || key.isArray || !isKeySourceType(key.sourceType)) {
    throw badRequest(`A reference can't point at ${target.labelPlural}'s key (${keyColumn}).`);
  }
  return {
    kind: "reference",
    name,
    target: {
      column: keyColumn,
      keyType: key.sourceType,
      schema: target.sourceSchema,
      table: target.sourceTable,
    },
  };
};

/** The column a field of `definition` is: a CHECK list for a select, a key for a reference. */
const ddlColumnOf = async (
  workspace: WorkspaceContext,
  source: DataSourceRow,
  column: NewColumn,
  definition: RegisteredFieldType,
  config: AttributeConfig,
): Promise<DdlColumn> => {
  const { reference } = column.config;
  if (definition.type === "record_reference") {
    if (!reference) {
      throw badRequest("A reference needs config.reference.targetObject: the object it points at.");
    }
    return await referenceColumn(workspace, source, column.name, reference.targetObject);
  }
  if (reference) {
    throw badRequest(`Only a reference takes config.reference, not a ${definition.label} field.`);
  }
  if (definition.type === "select") {
    const [first, ...rest] = (config.options ?? []).map((option) => option.value);
    if (first === undefined) {
      throw badRequest("A select needs at least one option: its column only takes those.");
    }
    return { kind: "choice", name: column.name, values: [first, ...rest] };
  }
  return { kind: "plain", name: column.name, type: definition.ddlColumn };
};

const planColumn = async (
  workspace: WorkspaceContext,
  source: DataSourceRow,
  column: NewColumn,
): Promise<PlannedColumn> => {
  const definition = await offeredFieldType(workspace.organizationId, column.type);
  const { reference: _reference, ...settings } = column.config;
  // A reference's config is the link the sync reads off its foreign key (`finishColumn`).
  const config =
    definition.type === "record_reference" ? {} : parseAttributeConfig(definition, settings);
  return {
    config,
    ddl: await ddlColumnOf(workspace, source, column, definition, config),
    definition,
    label: column.label === undefined ? null : storableLabel(column.label, "A field's name"),
    name: column.name,
  };
};

/**
 * Every column checked, in order; BAD_REQUEST for a name twice (or one `taken` already) and
 * CONFLICT for a field name twice or `labels` has (keys, see `nameKey`).
 */
const planColumns = async (
  workspace: WorkspaceContext,
  source: DataSourceRow,
  columns: readonly NewColumn[],
  taken: { labels: ReadonlySet<string>; names: ReadonlySet<string>; objectLabel: string },
) => {
  const names = new Set(taken.names);
  const labels = new Set(taken.labels);
  const planned: PlannedColumn[] = [];
  for (const column of columns) {
    if (names.has(column.name)) {
      throw conflict(`${taken.objectLabel} would have two columns named ${column.name}.`);
    }
    names.add(column.name);
    const one = await planColumn(workspace, source, column);
    const label = one.label ?? humanize(one.name);
    if (labels.has(nameKey(label))) {
      throw fieldLabelTaken(taken.objectLabel, label);
    }
    labels.add(nameKey(label));
    planned.push(one);
  }
  return planned;
};

/** Why `source` takes no schema change, or null when it does. */
const refusalOf = (source: DataSourceRow) =>
  source.accessMode === "schema_write"
    ? null
    : `${source.name} doesn't allow schema changes: an admin sets its access to "Rows & schema" in Settings → Data sources.`;

/** A relation the sync made an object of that can take a column: a table. */
const isTable = (object: ObjectRow) =>
  object.relationKind === "table" || object.relationKind === "partitioned_table";

const planAddColumns = async (
  workspace: WorkspaceContext,
  ref: string,
  columns: readonly NewColumn[],
): Promise<Plan> => {
  const {
    attributes,
    dataSource: source,
    object,
  } = await loadObjectSchema(db, workspace.organizationId, ref);
  if (!isTable(object)) {
    throw badRequest(`${object.labelPlural} is a view, not a table: it can't take a column.`);
  }
  const planned = await planColumns(workspace, source, columns, {
    labels: new Set(attributes.map((row) => row.labelKey)),
    names: new Set(attributes.map((row) => row.columnName)),
    objectLabel: object.labelPlural,
  });
  const [first, ...rest] = planned.map((column) => column.ddl);
  if (first === undefined) {
    throw badRequest("Name at least one column to add.");
  }
  const table = { schema: object.sourceSchema, table: object.sourceTable };
  return {
    columns: planned,
    label: null,
    refusal: refusalOf(source),
    source,
    statements: addColumnsStatements(table, [first, ...rest]),
    summary: `Added ${planned.map((column) => column.name).join(", ")} to ${table.schema}.${table.table}`,
    table,
  };
};

const planCreateTable = async (
  workspace: WorkspaceContext,
  target: Extract<SchemaTarget, { kind: "newTable" }>,
  columns: readonly NewColumn[],
): Promise<Plan> => {
  const source = await requireDataSourceRef(db, workspace.organizationId, target.dataSource);
  if (!source.schemas.includes(target.schema)) {
    throw badRequest(
      `${source.name} shows the schemas ${source.schemas.join(", ")}: create the table in one of them.`,
    );
  }
  const table = { schema: target.schema, table: target.table };
  const existing = await db.query.crmObject.findFirst({
    where: {
      dataSourceId: source.id,
      organizationId: workspace.organizationId,
      sourceSchema: table.schema,
      sourceTable: table.table,
    },
  });
  if (existing) {
    throw conflict(`${table.schema}.${table.table} is already ${existing.labelPlural}.`);
  }
  const label = target.label === undefined ? null : storableLabel(target.label, "An object's name");
  if (label !== null) {
    const named = await db.query.crmObject.findFirst({
      where: { nameKey: nameKey(label), organizationId: workspace.organizationId },
    });
    if (named) {
      throw objectNameTaken(label);
    }
  }
  const planned = await planColumns(workspace, source, columns, {
    labels: new Set(NEW_TABLE_COLUMNS.map((name) => nameKey(humanize(name)))),
    names: new Set(NEW_TABLE_COLUMNS),
    objectLabel: label ?? humanize(table.table),
  });
  return {
    columns: planned,
    label,
    refusal: refusalOf(source),
    source,
    statements: createTableStatements(
      table,
      planned.map((column) => column.ddl),
    ),
    summary: `Created the table ${table.schema}.${table.table}`,
    table,
  };
};

const planChange = (workspace: WorkspaceContext, { columns, target }: SchemaChangeInput) =>
  target.kind === "object"
    ? planAddColumns(workspace, target.object, columns)
    : planCreateTable(workspace, target, columns);

export const previewSchemaChange = async (
  workspace: WorkspaceContext,
  input: SchemaChangeInput,
): Promise<SchemaPreview> => {
  const plan = await planChange(workspace, input);
  return { refusal: plan.refusal, statements: plan.statements.map((query) => query.text) };
};

const DUPLICATES: ReadonlySet<string> = new Set(["42701", "42P07"]);

/** Whether a failure is the database having the column or table already. */
const isDuplicate = (causes: readonly Error[]) =>
  causes.some((cause) => cause instanceof postgres.PostgresError && DUPLICATES.has(cause.code));

/** The CONFLICT of a column or table the database has already, though no field or object is it. */
const alreadyThere = (plan: Plan) =>
  conflict(
    `${plan.table.schema}.${plan.table.table} has that already: sync ${plan.source.name} to see it.`,
  );

/** Logs the change (best effort: it stands whether or not its entry is written). */
const logSchemaChange = async (
  workspace: WorkspaceContext,
  plan: Plan,
  objectId: string | null,
) => {
  try {
    await db.insert(activity).values({
      actor: workspace.actor,
      kind: "schema_changed",
      objectId,
      organizationId: workspace.organizationId,
      payload: {
        statements: plan.statements.map((query) => query.text),
        summary: plan.summary,
      },
      userId: workspace.userId,
    });
  } catch (error) {
    console.warn(`[schema] couldn't log "${plan.summary}"`, error);
  }
};

/**
 * Gives a synced column's field the type, settings and name asked for. A reference keeps what the
 * sync linked: its foreign key is the reference.
 */
const finishColumn = async (
  workspace: WorkspaceContext,
  row: AttributeRow,
  column: PlannedColumn,
) => {
  const label = column.label ?? row.label;
  const reference = column.ddl.kind === "reference";
  const [updated] = await db
    .update(attribute)
    .set({
      config: reference ? row.config : column.config,
      label,
      labelKey: nameKey(label),
      type: reference ? row.type : column.definition.type,
    })
    .where(and(eq(attribute.organizationId, workspace.organizationId), eq(attribute.id, row.id)))
    .returning();
  return updated ?? row;
};

/** Names a new table's object (and its default view) as asked. */
const nameObject = async (workspace: WorkspaceContext, object: ObjectRow, label: string) => {
  const [named] = await db
    .update(crmObject)
    .set({ labelPlural: label, labelSingular: singularize(label), nameKey: nameKey(label) })
    .where(and(eq(crmObject.organizationId, workspace.organizationId), eq(crmObject.id, object.id)))
    .returning();
  await db
    .update(view)
    .set({ name: `All ${label.toLowerCase()}` })
    .where(and(eq(view.organizationId, workspace.organizationId), eq(view.objectId, object.id)));
  return named ?? object;
};

/** The object the sync made of (or keeps for) the plan's table. */
const syncedObject = (workspace: WorkspaceContext, plan: Plan) =>
  db.query.crmObject.findFirst({
    where: {
      dataSourceId: plan.source.id,
      organizationId: workspace.organizationId,
      sourceSchema: plan.table.schema,
      sourceTable: plan.table.table,
    },
  });

export const applySchemaChange = async (
  workspace: WorkspaceContext,
  input: SchemaChangeInput,
): Promise<SchemaChangeResult> => {
  const plan = await planChange(workspace, input);
  if (plan.refusal !== null) {
    throw forbidden(plan.refusal);
  }
  try {
    await openSource(plan.source).applySchema(plan.statements);
  } catch (error) {
    throw isDuplicate(causesOf(error)) ? alreadyThere(plan) : error;
  }
  let object: ObjectRow | undefined;
  try {
    await syncDataSource(plan.source);
    object = await syncedObject(workspace, plan);
  } finally {
    await logSchemaChange(workspace, plan, object?.id ?? null);
  }
  if (!object) {
    throw new Error(`The sync made no object of ${plan.table.schema}.${plan.table.table}.`);
  }
  if (plan.label !== null) {
    object = await nameObject(workspace, object, plan.label);
  }
  const synced = await loadAttributeRows(db, workspace.organizationId, object.id);
  const rows = new Map(synced.map((row) => [row.columnName, row]));
  const projected = toCrmObject(object, plan.source);
  const attributes = [];
  for (const column of plan.columns) {
    const row = rows.get(column.name);
    if (row) {
      attributes.push(toAttribute(await finishColumn(workspace, row, column), projected));
    }
  }
  return { attributes, object: projected };
};
