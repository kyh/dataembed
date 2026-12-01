import { ACCESS_MODE_LABELS, canChangeSchema } from "@repo/contract/data-source/data-source-schema";
import type { FieldConfig } from "@repo/contract/field/field-schema";
import { hasLiveColumn } from "@repo/contract/field/field-schema";
import { runInOrder } from "@repo/contract/run-in-order";
import type {
  ChangeSchemaInput,
  NewColumn,
  SchemaTarget,
} from "@repo/contract/schema/schema-change-schema";
import { NEW_TABLE_COLUMNS } from "@repo/contract/schema/schema-change-schema";
import { humanize, singularNoun } from "@repo/contract/text";
import { nameKey } from "@repo/contract/workspace/display-name";
import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import type { DbExecutor } from "@repo/db/drizzle-client";
import { fields as fieldTable, objects, views } from "@repo/db/drizzle-schema";

import { logBestEffort } from "../activity/activity-log.ts";
import type { DataSourceRow } from "../data-source/data-source-dto.ts";
import { openSource } from "../data-source/source-handle.ts";
import { syncAfterResponse, syncRecorded } from "../data-source/table-sync.ts";
import {
  badRequest,
  conflict,
  forbidden,
  postgresErrorOf,
  schemaRan,
  tableChanged,
} from "../errors.ts";
import type { FieldRow } from "../field/field-dto.ts";
import { toField } from "../field/field-dto.ts";
import type { RegisteredFieldType } from "../field/field-types.ts";
import { parseFieldConfig, registeredFieldType } from "../field/field-types.ts";
import { fieldLabelTaken, objectNameTaken, storableLabel } from "../names.ts";
import { columnsRefusalOf, tableGoneMessage } from "../object/capabilities.ts";
import { fieldLabelColumns, objectNameColumns } from "../object/metadata-store.ts";
import { loadFieldRows, loadObjectSchema, requireDataSourceRef } from "../object/metadata.ts";
import type { ObjectRow } from "../object/object-dto.ts";
import { toCrmObject } from "../object/object-dto.ts";
import type { DdlColumn, DdlTable } from "../postgres/ddl.ts";
import { addColumnsStatements, createTableStatements, isKeySourceType } from "../postgres/ddl.ts";
import type { SqlQuery } from "../postgres/sql.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";

interface PlannedColumn {
  config: FieldConfig;
  ddl: DdlColumn;
  definition: RegisteredFieldType;
  label: string | null;
  name: string;
}

interface PlanBase {
  columns: PlannedColumn[];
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

  if (definition?.offered !== true) {
    throw badRequest(`"${type}" isn't a field type a column can be added as.`);
  }

  return definition;
};

const referenceColumn = async (
  workspace: WorkspaceContext,
  source: DataSourceRow,
  name: string,
  targetRef: string,
) => {
  const schema = await loadObjectSchema(db, workspace.workspaceId, targetRef);
  const target = schema.object;

  if (target.dataSourceId !== source.id) {
    throw badRequest(
      `${target.labelPlural} is in another data source: a reference points at an object of its own data source.`,
    );
  }

  const [keyColumn, ...more] = target.keyColumns ?? [];

  if (keyColumn === undefined || more.length > 0) {
    throw badRequest(
      `${target.labelPlural} needs a key of one column for a reference to point at it.`,
    );
  }

  const key = schema.fields.find((row) => row.sourceColumn === keyColumn);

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
  } satisfies DdlColumn;
};

const ddlColumnOf = async (
  workspace: WorkspaceContext,
  source: DataSourceRow,
  column: NewColumn,
  definition: RegisteredFieldType,
  config: FieldConfig,
) => {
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

    return { kind: "choice", name: column.name, values: [first, ...rest] } satisfies DdlColumn;
  }

  return { kind: "plain", name: column.name, type: definition.ddlColumn } satisfies DdlColumn;
};

const planColumn = async (
  workspace: WorkspaceContext,
  source: DataSourceRow,
  column: NewColumn,
) => {
  const definition = offeredFieldType(column.type);
  const { reference: _reference, ...settings } = column.config;

  const config =
    definition.type === "record_reference" ? {} : parseFieldConfig(definition, settings);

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

  await runInOrder(columns, async (column) => {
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
  });

  return planned;
};

const takenBy = (fields: readonly FieldRow[], adding: readonly string[]) => {
  const added = new Set(adding);
  const labels = new Set<string>();
  const names = new Set<string>();

  for (const row of fields) {
    if (hasLiveColumn(row)) {
      names.add(row.sourceColumn);
      labels.add(row.labelKey);
    } else if (!added.has(row.sourceColumn)) {
      labels.add(row.labelKey);
    }
  }

  return { labels, names };
};

const accessRefusal = (source: DataSourceRow) =>
  `${source.name} doesn't allow schema changes: an admin sets its access to "${ACCESS_MODE_LABELS.schema_write}" in Settings → Data sources.`;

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
      const exhaustive: never = refusal;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const planAddColumns = async (
  workspace: WorkspaceContext,
  ref: string,
  columns: readonly NewColumn[],
) => {
  const {
    fields,
    dataSource: source,
    object,
  } = await loadObjectSchema(db, workspace.workspaceId, ref);

  const refusal = addColumnsRefusal(object, source);

  const planned = await planColumns(workspace, source, columns, {
    ...takenBy(
      fields,
      columns.map((column) => column.name),
    ),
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
  } satisfies Plan;
};

const syncedObject = (workspace: WorkspaceContext, plan: Pick<PlanBase, "source" | "table">) =>
  db.query.objects.findFirst({
    where: {
      dataSourceId: plan.source.id,
      sourceSchema: plan.table.schema,
      sourceTable: plan.table.table,
      workspaceId: workspace.workspaceId,
    },
  });

const planCreateTable = async (
  workspace: WorkspaceContext,
  target: Extract<SchemaTarget, { kind: "newTable" }>,
  columns: readonly NewColumn[],
) => {
  const source = await requireDataSourceRef(db, workspace.workspaceId, target.dataSource);

  if (!source.schemas.includes(target.schema)) {
    throw badRequest(
      `${source.name} shows the schemas ${source.schemas.join(", ")}: create the table in one of them.`,
    );
  }

  const table = { schema: target.schema, table: target.table };
  const existing = await syncedObject(workspace, { source, table });

  if (existing && !existing.missing) {
    throw conflict(`${table.schema}.${table.table} is already ${existing.labelPlural}.`);
  }

  const label = target.label === undefined ? null : storableLabel(target.label, "An object's name");

  if (label !== null) {
    const named = await db.query.objects.findFirst({
      where: { labelPluralKey: nameKey(label), workspaceId: workspace.workspaceId },
    });

    if (named && named.id !== existing?.id) {
      throw objectNameTaken(label);
    }
  }

  const revived = existing
    ? takenBy(await loadFieldRows(db, workspace.workspaceId, existing.id), [
        ...NEW_TABLE_COLUMNS,
        ...columns.map((column) => column.name),
      ])
    : null;

  const planned = await planColumns(workspace, source, columns, {
    labels: new Set([
      ...NEW_TABLE_COLUMNS.map((name) => nameKey(humanize(name))),
      ...(revived?.labels ?? []),
    ]),
    names: new Set(NEW_TABLE_COLUMNS),
    objectLabel: label ?? existing?.labelPlural ?? humanize(table.table),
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
  } satisfies Plan;
};

const planChange = async (workspace: WorkspaceContext, { columns, target }: ChangeSchemaInput) =>
  target.kind === "object"
    ? await planAddColumns(workspace, target.object, columns)
    : await planCreateTable(workspace, target, columns);

export const previewSchemaChange = async (
  workspace: WorkspaceContext,
  input: ChangeSchemaInput,
) => {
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

const logSchemaChange = async (workspace: WorkspaceContext, plan: Plan, objectId: string | null) =>
  await logBestEffort(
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

const finishColumn = async (
  executor: DbExecutor,
  workspace: WorkspaceContext,
  row: FieldRow,
  column: PlannedColumn,
) => {
  const label = column.label ?? row.label;
  const reference = column.ddl.kind === "reference";

  const [updated] = await executor
    .update(fieldTable)
    .set({
      config: reference ? row.config : column.config,
      ...fieldLabelColumns(label),
      type: reference ? row.type : column.definition.type,
    })
    .where(and(eq(fieldTable.workspaceId, workspace.workspaceId), eq(fieldTable.id, row.id)))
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
    .update(objects)
    .set({ ...objectNameColumns(label), labelSingular: singularNoun(label) })
    .where(and(eq(objects.workspaceId, workspace.workspaceId), eq(objects.id, object.id)))
    .returning();

  await executor
    .update(views)
    .set({ name: `All ${label.toLowerCase()}` })
    .where(and(eq(views.workspaceId, workspace.workspaceId), eq(views.objectId, object.id)));

  return named ?? object;
};

const finish = async (workspace: WorkspaceContext, plan: Plan, object: ObjectRow) =>
  await db.transaction(async (tx) => {
    const named =
      plan.kind === "createTable" && plan.label !== null
        ? await nameObject(tx, workspace, object, plan.label)
        : object;

    const synced = await loadFieldRows(tx, workspace.workspaceId, named.id);
    const rows = new Map(synced.map((row) => [row.sourceColumn, row]));
    const projected = toCrmObject(named, plan.source);

    const fields = await runInOrder(plan.columns, async (column) => {
      const row = rows.get(column.name);

      if (!row) {
        throw new Error(`The sync made no field of ${column.name}.`);
      }

      return toField(await finishColumn(tx, workspace, row, column), projected);
    });

    return { fields, object: projected };
  });

const setUp = async (workspace: WorkspaceContext, plan: Plan) => {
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

const syncAfterFailedSetUp = async (plan: Plan) => {
  try {
    await syncAfterResponse(plan.source);
  } catch (error) {
    console.error(`[schema] the sync after "${plan.summary}" couldn't be claimed`, error);
  }
};

export const applySchemaChange = async (workspace: WorkspaceContext, input: ChangeSchemaInput) => {
  const plan = await planChange(workspace, input);

  if (plan.refusal !== null) {
    throw forbidden(plan.refusal);
  }

  try {
    const handle = await openSource(plan.source);
    await handle.applySchema(plan.statements);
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
