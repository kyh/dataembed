import { ACCESS_MODE_LABELS, canChangeSchema } from "@repo/contract/data-source/data-source-schema";
import { hasLiveColumn } from "@repo/contract/field/field-schema";
import type { SchemaAlterInput, SchemaAlterOp } from "@repo/contract/schema/schema-alter-schema";
import { expressionProblem } from "@repo/contract/schema/schema-alter-schema";
import { MAX_SQL_NAME_LENGTH } from "@repo/contract/schema/schema-change-schema";
import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { fields, objects } from "@repo/db/drizzle-schema";

import { logBestEffort } from "../activity/activity-log";
import type { DataSourceRow } from "../data-source/data-source-dto";
import { assertTablePresent } from "../data-source/drift";
import { openSource } from "../data-source/source-handle";
import { syncAfterResponse, syncRecorded } from "../data-source/table-sync";
import { badRequest, forbidden, schemaRan, tableChanged } from "../errors";
import { tableGoneMessage, tableName } from "../object/capabilities";
import { loadObjectSchema } from "../object/metadata";
import type { ObjectRow } from "../object/object-dto";
import { toCrmObject } from "../object/object-dto";
import type { DdlAlter, DdlTable } from "../postgres/ddl";
import { alterStatements } from "../postgres/ddl";
import type { SourceTableStructure } from "../postgres/source";
import type { SqlQuery } from "../postgres/sql";
import type { WorkspaceContext } from "../workspace/workspace-context";

interface Renames {
  columns: [from: string, to: string][];
  table: string | null;
}

interface AlterPlan {
  object: ObjectRow;
  refusal: string | null;
  renames: Renames;
  source: DataSourceRow;
  statements: SqlQuery[];
  summary: string;
  table: DdlTable;
}

interface Resolving {
  columns: Set<string>;
  names: Set<string>;
  structure: SourceTableStructure;
  table: DdlTable;
  workspace: WorkspaceContext;
}

const LAST_ONLY: ReadonlySet<SchemaAlterOp["op"]> = new Set(["dropTable", "renameTable"]);

const TABLE_KINDS: ReadonlySet<ObjectRow["relationKind"]> = new Set(["table", "partitioned_table"]);

const accessRefusal = (source: DataSourceRow) =>
  `${source.name} doesn't allow schema changes: an admin sets its access to "${ACCESS_MODE_LABELS.schema_write}" in Settings → Data sources.`;

const checkedExpression = (expression: string) => {
  const problem = expressionProblem(expression);

  if (problem !== null) {
    throw badRequest(problem);
  }

  return expression;
};

const liveColumn = (state: Resolving, column: string) => {
  if (!state.columns.has(column)) {
    throw badRequest(
      `${state.table.schema}.${state.table.table} has no column ${column}: name one of ${[...state.columns].join(", ")}, or sync its data source if it was just added.`,
    );
  }

  return column;
};

const liveColumns = (state: Resolving, columns: readonly string[]) => {
  if (new Set(columns).size !== columns.length) {
    throw badRequest("Name each column once.");
  }

  return columns.map((column) => liveColumn(state, column));
};

const SUFFIX_ROOM = 4;

const defaultName = (state: Resolving, columns: readonly string[], suffix: string) => {
  const room = MAX_SQL_NAME_LENGTH - suffix.length - 1 - SUFFIX_ROOM;
  const stem = [state.table.table, ...columns].join("_").slice(0, room);
  let name = `${stem}_${suffix}`;

  for (let n = 1; state.names.has(name); n += 1) {
    name = `${stem}${n}_${suffix}`;
  }

  return name;
};

const claimName = (
  state: Resolving,
  given: string | undefined,
  columns: readonly string[],
  suffix: string,
) => {
  const name = given ?? defaultName(state, columns, suffix);

  if (state.names.has(name)) {
    throw badRequest(`The table already has an index or constraint named ${name}.`);
  }

  state.names.add(name);

  return name;
};

const enumOf = (state: Resolving, column: string) => {
  const found = state.structure.enums.find((one) => one.column === liveColumn(state, column));

  if (!found) {
    throw badRequest(`${column} doesn't hold an enum, so it has no values to add or rename.`);
  }

  return found;
};

const existing = (names: readonly string[], name: string, what: string) => {
  if (!names.includes(name)) {
    throw badRequest(
      names.length === 0
        ? `The table has no ${what}s.`
        : `The table has no ${what} named ${name}: it has ${names.join(", ")}.`,
    );
  }

  return name;
};

const foreignTarget = async (
  state: Resolving,
  source: DataSourceRow,
  references: Extract<SchemaAlterOp, { op: "addForeignKey" }>["references"],
) => {
  const target = await loadObjectSchema(db, state.workspace.workspaceId, references.object);

  if (target.dataSource.id !== source.id) {
    throw badRequest(
      `${target.object.labelPlural} is in another data source: a foreign key points at a table of its own database.`,
    );
  }

  assertTablePresent({ object: target.object });
  const columns = new Set(target.fields.filter(hasLiveColumn).map((row) => row.sourceColumn));

  for (const column of references.columns) {
    if (!columns.has(column)) {
      throw badRequest(`${tableName(target.object)} has no column ${column}.`);
    }
  }

  return {
    columns: references.columns,
    schema: target.object.sourceSchema,
    table: target.object.sourceTable,
  };
};

const columnOps = (state: Resolving, op: SchemaAlterOp) => {
  switch (op.op) {
    case "dropColumn": {
      state.columns.delete(liveColumn(state, op.column));

      return { column: op.column, kind: "dropColumn" } satisfies DdlAlter;
    }

    case "renameColumn": {
      liveColumn(state, op.column);

      if (state.columns.has(op.to)) {
        throw badRequest(`The table already has a column named ${op.to}.`);
      }

      state.columns.delete(op.column);
      state.columns.add(op.to);

      return { column: op.column, kind: "renameColumn", to: op.to } satisfies DdlAlter;
    }

    case "setColumnType": {
      return {
        array: op.array,
        column: liveColumn(state, op.column),
        kind: "setColumnType",
        type: op.type,
      } satisfies DdlAlter;
    }

    case "setNullable": {
      return {
        column: liveColumn(state, op.column),
        kind: "setNullable",
        nullable: op.nullable,
      } satisfies DdlAlter;
    }

    case "setDefault": {
      return {
        column: liveColumn(state, op.column),
        default: op.default === null ? null : checkedExpression(op.default),
        kind: "setDefault",
      } satisfies DdlAlter;
    }

    default: {
      return null;
    }
  }
};

const enumOps = (state: Resolving, op: SchemaAlterOp) => {
  switch (op.op) {
    case "addEnumValue": {
      const found = enumOf(state, op.column);

      if (found.values.includes(op.value)) {
        throw badRequest(`${found.type} already has the value ${op.value}.`);
      }

      return {
        after: op.after === undefined ? null : existing(found.values, op.after, "value"),
        kind: "addEnumValue",
        type: { name: found.typeName, schema: found.typeSchema },
        value: op.value,
      } satisfies DdlAlter;
    }

    case "renameEnumValue": {
      const found = enumOf(state, op.column);
      existing(found.values, op.from, "value");

      if (found.values.includes(op.to)) {
        throw badRequest(`${found.type} already has the value ${op.to}.`);
      }

      return {
        from: op.from,
        kind: "renameEnumValue",
        to: op.to,
        type: { name: found.typeName, schema: found.typeSchema },
      } satisfies DdlAlter;
    }

    default: {
      return null;
    }
  }
};

const structureOps = (state: Resolving, op: SchemaAlterOp) => {
  const { structure } = state;

  switch (op.op) {
    case "createIndex": {
      const columns = liveColumns(state, op.columns);

      return {
        columns,
        kind: "createIndex",
        method: op.method,
        name: claimName(state, op.name, columns, "idx"),
        unique: op.unique,
        where: op.where === undefined ? null : checkedExpression(op.where),
      } satisfies DdlAlter;
    }

    case "dropIndex": {
      const index = structure.indexes.find((one) => one.name === op.name);

      if (index?.primary === true) {
        throw badRequest(`${op.name} is the primary key's index: drop the constraint instead.`);
      }

      existing(
        structure.indexes.map((one) => one.name),
        op.name,
        "index",
      );

      return { kind: "dropIndex", name: op.name } satisfies DdlAlter;
    }

    case "addUnique": {
      const columns = liveColumns(state, op.columns);

      return {
        columns,
        kind: "addUnique",
        name: claimName(state, op.name, columns, "key"),
      } satisfies DdlAlter;
    }

    case "addCheck": {
      return {
        expression: checkedExpression(op.expression),
        kind: "addCheck",
        name: claimName(state, op.name, [], "check"),
      } satisfies DdlAlter;
    }

    case "dropConstraint": {
      existing(
        structure.constraints.map((one) => one.name),
        op.name,
        "constraint",
      );

      return { kind: "dropConstraint", name: op.name } satisfies DdlAlter;
    }

    case "setTrigger": {
      existing(
        structure.triggers.map((one) => one.name),
        op.name,
        "trigger",
      );

      return { enabled: op.enabled, kind: "setTrigger", name: op.name } satisfies DdlAlter;
    }

    case "setRowLevelSecurity": {
      return { enabled: op.enabled, kind: "setRowLevelSecurity" } satisfies DdlAlter;
    }

    case "dropTable": {
      return { cascade: op.cascade, kind: "dropTable" } satisfies DdlAlter;
    }

    case "renameTable": {
      return { kind: "renameTable", to: op.to } satisfies DdlAlter;
    }

    default: {
      return null;
    }
  }
};

const resolveOp = async (state: Resolving, source: DataSourceRow, op: SchemaAlterOp) => {
  if (op.op === "addForeignKey") {
    const columns = liveColumns(state, op.columns);
    const target = await foreignTarget(state, source, op.references);

    if (target.columns.length !== columns.length) {
      throw badRequest("A foreign key names as many columns on each side.");
    }

    return {
      columns,
      kind: "addForeignKey",
      name: claimName(state, op.name, columns, "fkey"),
      onDelete: op.onDelete,
      onUpdate: op.onUpdate,
      target,
    } satisfies DdlAlter;
  }

  const resolved = columnOps(state, op) ?? enumOps(state, op) ?? structureOps(state, op);

  if (resolved === null) {
    throw new Error(`No compiler for the op ${op.op}.`);
  }

  return resolved;
};

const columnSummary = (alter: DdlAlter) => {
  switch (alter.kind) {
    case "dropColumn": {
      return `dropped the column ${alter.column}`;
    }

    case "renameColumn": {
      return `renamed ${alter.column} to ${alter.to}`;
    }

    case "setColumnType": {
      return `changed ${alter.column} to ${alter.type}${alter.array ? "[]" : ""}`;
    }

    case "setNullable": {
      return `made ${alter.column} ${alter.nullable ? "nullable" : "required (NOT NULL)"}`;
    }

    case "setDefault": {
      return alter.default === null
        ? `dropped ${alter.column}'s default`
        : `set ${alter.column}'s default`;
    }

    case "addEnumValue": {
      return `added ${alter.value} to ${alter.type.name}`;
    }

    case "renameEnumValue": {
      return `renamed ${alter.type.name}'s ${alter.from} to ${alter.to}`;
    }

    default: {
      return null;
    }
  }
};

const tableSummary = (alter: DdlAlter) => {
  switch (alter.kind) {
    case "addCheck": {
      return `added the check constraint ${alter.name}`;
    }

    case "addForeignKey": {
      return `added the foreign key ${alter.name}`;
    }

    case "addUnique": {
      return `added the unique constraint ${alter.name}`;
    }

    case "createIndex": {
      return `created the index ${alter.name}`;
    }

    case "dropConstraint": {
      return `dropped the constraint ${alter.name}`;
    }

    case "dropIndex": {
      return `dropped the index ${alter.name}`;
    }

    case "dropTable": {
      return "dropped the table";
    }

    case "renameTable": {
      return `renamed the table to ${alter.to}`;
    }

    case "setRowLevelSecurity": {
      return `turned row-level security ${alter.enabled ? "on" : "off"}`;
    }

    case "setTrigger": {
      return `${alter.enabled ? "enabled" : "disabled"} the trigger ${alter.name}`;
    }

    default: {
      return alter.kind;
    }
  }
};

const summaryOf = (alter: DdlAlter) => columnSummary(alter) ?? tableSummary(alter);

const renamesOf = (alters: readonly DdlAlter[]) => {
  const renames: Renames = { columns: [], table: null };

  for (const alter of alters) {
    if (alter.kind === "renameColumn") {
      renames.columns.push([alter.column, alter.to]);
    }

    if (alter.kind === "renameTable") {
      renames.table = alter.to;
    }
  }

  return renames;
};

const assertOrder = (ops: readonly SchemaAlterOp[]) => {
  const early = ops.slice(0, -1).find((op) => LAST_ONLY.has(op.op));

  if (early) {
    throw badRequest(`${early.op} comes last: every other op names the table as it was.`);
  }
};

const liveStructure = async (source: DataSourceRow, object: ObjectRow) => {
  const handle = await openSource(source);
  const structure = await handle.reader.structure(object.sourceSchema, object.sourceTable);

  if (structure === null) {
    throw tableChanged(tableGoneMessage(object));
  }

  return structure;
};

const planAlter = async (workspace: WorkspaceContext, input: SchemaAlterInput) => {
  const {
    dataSource: source,
    fields: fieldRows,
    object,
  } = await loadObjectSchema(db, workspace.workspaceId, input.object);

  assertTablePresent({ object });

  if (!TABLE_KINDS.has(object.relationKind)) {
    throw badRequest(
      `${tableName(object)} is a ${object.relationKind.replaceAll("_", " ")}, not a table: it can't be altered here.`,
    );
  }

  assertOrder(input.ops);
  const structure = await liveStructure(source, object);
  const table = { schema: object.sourceSchema, table: object.sourceTable };

  const state: Resolving = {
    columns: new Set(fieldRows.filter(hasLiveColumn).map((row) => row.sourceColumn)),
    names: new Set([
      ...structure.indexes.map((index) => index.name),
      ...structure.constraints.map((constraint) => constraint.name),
    ]),
    structure,
    table,
    workspace,
  };

  const alters: DdlAlter[] = [];

  for (const op of input.ops) {
    // oxlint-disable-next-line no-await-in-loop -- each step depends on the one before
    alters.push(await resolveOp(state, source, op));
  }

  return {
    object,
    refusal: canChangeSchema(source.accessMode) ? null : accessRefusal(source),
    renames: renamesOf(alters),
    source,
    statements: alterStatements(table, alters),
    summary: `${tableName(object)}: ${alters.map(summaryOf).join("; ")}`,
    table,
  } satisfies AlterPlan;
};

export const previewSchemaAlter = async (workspace: WorkspaceContext, input: SchemaAlterInput) => {
  const plan = await planAlter(workspace, input);

  return { refusal: plan.refusal, statements: plan.statements.map((query) => query.text) };
};

const carryRenames = (workspace: WorkspaceContext, plan: AlterPlan) =>
  db.transaction(async (tx) => {
    for (const [from, to] of plan.renames.columns) {
      // oxlint-disable-next-line no-await-in-loop -- statements run in order on one transaction's connection
      await tx
        .update(fields)
        .set({ sourceColumn: to })
        .where(
          and(
            eq(fields.workspaceId, workspace.workspaceId),
            eq(fields.objectId, plan.object.id),
            eq(fields.sourceColumn, from),
          ),
        );
    }

    if (plan.renames.table !== null) {
      await tx
        .update(objects)
        .set({ sourceTable: plan.renames.table })
        .where(and(eq(objects.workspaceId, workspace.workspaceId), eq(objects.id, plan.object.id)));
    }
  });

const logAlter = (workspace: WorkspaceContext, plan: AlterPlan) =>
  logBestEffort(
    workspace,
    [
      {
        body: {
          kind: "schema_changed",
          statements: plan.statements.map((query) => query.text),
          summary: plan.summary,
        },
        objectId: plan.object.id,
        recordId: null,
      },
    ],
    `the schema change "${plan.summary}"`,
  );

const setUp = async (workspace: WorkspaceContext, plan: AlterPlan) => {
  try {
    await carryRenames(workspace, plan);
    await syncRecorded(plan.source);

    const synced = await db.query.objects.findFirst({
      where: { id: plan.object.id, workspaceId: workspace.workspaceId },
    });

    if (!synced) {
      throw new Error(`${tableName(plan.object)}'s object is gone after its sync.`);
    }

    return toCrmObject(synced, plan.source);
  } finally {
    await logAlter(workspace, plan);
  }
};

export const applySchemaAlter = async (workspace: WorkspaceContext, input: SchemaAlterInput) => {
  const plan = await planAlter(workspace, input);

  if (plan.refusal !== null) {
    throw forbidden(plan.refusal);
  }

  const handle = await openSource(plan.source);
  await handle.applySchema(plan.statements);

  try {
    const object = await setUp(workspace, plan);

    return { object, statements: plan.statements.map((query) => query.text) };
  } catch (error) {
    console.error(`[schema] "${plan.summary}" ran, but setting it up failed`, error);

    try {
      await syncAfterResponse(plan.source);
    } catch (error_) {
      console.error(`[schema] the sync after "${plan.summary}" couldn't be claimed`, error_);
    }

    throw schemaRan(
      `${plan.summary} ran, but its objects and fields weren't set up: they show once a sync of ${plan.source.name} finds them (one has started). Don't make this change again.`,
      error,
    );
  }
};
