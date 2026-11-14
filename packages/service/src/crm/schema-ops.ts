// Applying runs the change in the source, then syncs it, so each column becomes a field and a new
// table an object; those then take the types, settings and names asked for, all or none. Logged as
// `schema_changed` once per change that ran, which nothing undoes. The SQL's commit is the point of
// no return: a failure after it is `schemaRan`, the change stands, and a sync starts.
import type { AttributeConfig } from "@repo/contract/crm/attribute-schema";
import { ACCESS_MODE_LABELS, canChangeSchema } from "@repo/contract/data-source/data-source-schema";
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
import { attribute, crmObject, view } from "@repo/db/drizzle-schema";

import type { DdlColumn, DdlTable } from "../datasource/ddl";
import { addColumnsStatements, createTableStatements, isKeySourceType } from "../datasource/ddl";
import type { SqlQuery } from "../datasource/sql";
import { registeredFieldType } from "../plugins/registry";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { logBestEffort } from "./activity-log";
import { columnsRefusalOf, tableGoneMessage } from "./capabilities";
import type { DbExecutor } from "./db-executor";
import type { AttributeRow, DataSourceRow, ObjectRow } from "./dto";
import { toAttribute, toCrmObject } from "./dto";
import {
  badRequest,
  conflict,
  forbidden,
  postgresErrorOf,
  schemaRan,
  tableChanged,
} from "./errors";
import type { RegisteredFieldType } from "./field-types";
import { parseAttributeConfig } from "./field-types";
import { loadAttributeRows, loadObjectSchema, requireDataSourceRef } from "./metadata";
import { attributeLabelColumns, objectNameColumns } from "./metadata-store";
import { fieldLabelTaken, objectNameTaken, storableLabel } from "./names";
import { singularize } from "./slugs";
import { openSource } from "./sources";
import { syncAfterResponse, syncRecorded } from "./table-sync";

interface PlannedColumn {
  config: AttributeConfig;
  ddl: DdlColumn;
  definition: RegisteredFieldType;
  /** The field's name when one was asked for; else the sync's, from the column's name. */
  label: string | null;
  name: string;
}

interface PlanBase {
  columns: PlannedColumn[];
  /** Why its source won't run it: a preview shows this beside the SQL, and an apply is refused. */
  refusal: string | null;
  source: DataSourceRow;
  statements: SqlQuery[];
  summary: string;
  table: DdlTable;
}

type Plan =
  | (PlanBase & { kind: "addColumns"; object: ObjectRow })
  | (PlanBase & { kind: "createTable"; label: string | null });

const offeredFieldType = (type: string) => {
  const definition = registeredFieldType(type);
  if (!definition?.offered) {
    throw badRequest(`"${type}" isn't a field type a column can be added as.`);
  }
  return definition;
};

const referenceColumn = async (
  workspace: WorkspaceContext,
  source: DataSourceRow,
  name: string,
  targetRef: string,
): Promise<DdlColumn> => {
  const schema = await loadObjectSchema(db, workspace.organizationId, targetRef);
  const target = schema.object;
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
  const key = schema.attributes.find((row) => row.columnName === keyColumn);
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
  const definition = offeredFieldType(column.type);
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

const accessRefusal = (source: DataSourceRow) =>
  `${source.name} doesn't allow schema changes: an admin sets its access to "${ACCESS_MODE_LABELS.schema_write}" in Settings → Data sources.`;

/**
 * A table that is gone, or a relation that is no table, is no plan at all. The source's access is
 * the plan's refusal: a preview still shows its SQL.
 */
const addColumnsRefusal = (object: ObjectRow, source: DataSourceRow) => {
  const refusal = columnsRefusalOf(object, source);
  switch (refusal) {
    case null: {
      return null;
    }
    case "schema_access": {
      return accessRefusal(source);
    }
    case "not_a_table": {
      throw badRequest(`${object.labelPlural} is a view, not a table: it can't take a column.`);
    }
    case "table_missing": {
      throw tableChanged(tableGoneMessage(object));
    }
    default: {
      throw refusal satisfies never;
    }
  }
};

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
  const refusal = addColumnsRefusal(object, source);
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
    kind: "addColumns",
    object,
    refusal,
    source,
    statements: addColumnsStatements(table, [first, ...rest]),
    summary: `Added ${planned.map((column) => column.name).join(", ")} to ${table.schema}.${table.table}`,
    table,
  };
};

const syncedObject = (workspace: WorkspaceContext, plan: Pick<PlanBase, "source" | "table">) =>
  db.query.crmObject.findFirst({
    where: {
      dataSourceId: plan.source.id,
      organizationId: workspace.organizationId,
      sourceSchema: plan.table.schema,
      sourceTable: plan.table.table,
    },
  });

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
  const existing = await syncedObject(workspace, { source, table });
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
    kind: "createTable",
    label,
    refusal: canChangeSchema(source.accessMode) ? null : accessRefusal(source),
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
  return {
    refusal: plan.refusal,
    statements: plan.statements.map((query) => query.text),
  };
};

const DUPLICATES: ReadonlySet<string> = new Set(["42701", "42P07"]);

const alreadyThere = (plan: Plan) =>
  conflict(
    `${plan.table.schema}.${plan.table.table} has a column or table of that name already, so nothing ran: sync ${plan.source.name} to see it.`,
  );

const logSchemaChange = (workspace: WorkspaceContext, plan: Plan, objectId: string | null) =>
  logBestEffort(
    workspace,
    [
      {
        body: {
          kind: "schema_changed",
          statements: plan.statements.map((query) => query.text),
          summary: plan.summary,
        },
        objectId,
        recordId: null,
      },
    ],
    `the schema change "${plan.summary}"`,
  );

/** A reference keeps what the sync linked: its foreign key is the reference. */
const finishColumn = async (
  executor: DbExecutor,
  workspace: WorkspaceContext,
  row: AttributeRow,
  column: PlannedColumn,
) => {
  const label = column.label ?? row.label;
  const reference = column.ddl.kind === "reference";
  const [updated] = await executor
    .update(attribute)
    .set({
      config: reference ? row.config : column.config,
      ...attributeLabelColumns(label),
      type: reference ? row.type : column.definition.type,
    })
    .where(and(eq(attribute.organizationId, workspace.organizationId), eq(attribute.id, row.id)))
    .returning();
  return updated ?? row;
};

const nameObject = async (
  executor: DbExecutor,
  workspace: WorkspaceContext,
  object: ObjectRow,
  label: string,
) => {
  const [named] = await executor
    .update(crmObject)
    .set({ ...objectNameColumns(label), labelSingular: singularize(label) })
    .where(and(eq(crmObject.organizationId, workspace.organizationId), eq(crmObject.id, object.id)))
    .returning();
  await executor
    .update(view)
    .set({ name: `All ${label.toLowerCase()}` })
    .where(and(eq(view.organizationId, workspace.organizationId), eq(view.objectId, object.id)));
  return named ?? object;
};

/** All or none: a planned column the sync made no field of fails the whole setup. */
const finish = (workspace: WorkspaceContext, plan: Plan, object: ObjectRow) =>
  db.transaction(async (tx): Promise<SchemaChangeResult> => {
    const named =
      plan.kind === "createTable" && plan.label !== null
        ? await nameObject(tx, workspace, object, plan.label)
        : object;
    const synced = await loadAttributeRows(tx, workspace.organizationId, named.id);
    const rows = new Map(synced.map((row) => [row.columnName, row]));
    const projected = toCrmObject(named, plan.source);
    const attributes = [];
    for (const column of plan.columns) {
      const row = rows.get(column.name);
      if (!row) {
        throw new Error(`The sync made no field of ${column.name}.`);
      }
      attributes.push(toAttribute(await finishColumn(tx, workspace, row, column), projected));
    }
    return { attributes, object: projected };
  });

/** Logged whatever happens, on the object it made or changed. */
const setUp = async (workspace: WorkspaceContext, plan: Plan): Promise<SchemaChangeResult> => {
  let object: ObjectRow | undefined;
  try {
    await syncRecorded(plan.source);
    object = await syncedObject(workspace, plan);
    if (!object) {
      throw new Error(`The sync made no object of ${plan.table.schema}.${plan.table.table}.`);
    }
    return await finish(workspace, plan, object);
  } finally {
    const changed = plan.kind === "addColumns" ? plan.object.id : null;
    await logSchemaChange(workspace, plan, object?.id ?? changed);
  }
};

const notSetUp = (plan: Plan, cause: unknown) => {
  console.error(`[schema] "${plan.summary}" ran, but setting it up failed`, cause);
  const source = plan.source.name;
  const unset =
    plan.kind === "addColumns"
      ? `its fields weren't set up: they show once a sync of ${source} finds them (one has started), named and typed from their columns`
      : `its object wasn't set up: it shows once a sync of ${source} finds it (one has started), its fields named and typed from their columns`;
  return schemaRan(`${plan.summary}, but ${unset}. Don't make this change again.`, cause);
};

/** Never throws: the caller is on its way out with the refusal, which a failed claim must not replace. */
const syncAfterFailedSetUp = async (plan: Plan) => {
  try {
    await syncAfterResponse(plan.source);
  } catch (error) {
    console.error(`[schema] the sync after "${plan.summary}" couldn't be claimed`, error);
  }
};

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
    throw postgresErrorOf(error, DUPLICATES) === null ? error : alreadyThere(plan);
  }
  try {
    return await setUp(workspace, plan);
  } catch (error) {
    await syncAfterFailedSetUp(plan);
    throw notSetUp(plan, error);
  }
};
