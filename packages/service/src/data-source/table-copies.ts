import type { CopyJob, CopyReport, CopySide } from "@repo/contract/bridge/bridge-protocol";
import type { CopyTablesInput, TableCopy } from "@repo/contract/data-source/table-copy-schema";
import { ACCESS_MODE_LABELS, canChangeSchema } from "@repo/contract/data-source/data-source-schema";
import { pluralize } from "@repo/contract/text";
import { and, eq, inArray, ne, or } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import type { CopiedTable } from "@repo/db/drizzle-schema";
import { crmObject, dataSource, tableCopy } from "@repo/db/drizzle-schema";

import type { SourceHandle } from "../postgres/handle";
import type { CopyMapping, TableDefinition } from "../postgres/table-copy";
import {
  COPY_STATEMENT_TIMEOUT_MS,
  copyCommandsOf,
  copyStatements,
  existingTables,
  existingTypes,
  inSnapshot,
  readTableDefinitions,
  runCopy,
  sideScope,
  unsupportedTypeOf,
} from "../postgres/table-copy";
import type { TransactionScope } from "../postgres/transaction";
import type { WorkspaceContext } from "../workspace/workspace-context";
import type { BridgeRow } from "../bridge/bridge-status";
import { logBestEffort, logStampedBestEffort, stampOf } from "../activity/activity-log";
import { startBackground } from "../background";
import type { DataSourceRow, ObjectRow } from "../crm/dto";
import { badRequest, conflict, forbidden, notFound } from "../crm/errors";
import { requireDataSourceRef } from "../crm/metadata";
import { openSource, remoteLoginOf } from "./sources";
import { syncRecorded } from "./table-sync";

const INTERRUPTED_AFTER_MS = 20 * 60 * 1000;

const PROGRESS_EVERY_MS = 1000;

type CopyRow = typeof tableCopy.$inferSelect;

interface CopyPlan {
  from: DataSourceRow;
  objects: ObjectRow[];
  to: DataSourceRow;
  targetSchema: string;
}

const tableName = (table: { schema: string; table: string }) => `${table.schema}.${table.table}`;

const copyStateOf = (row: CopyRow, now: number) =>
  row.state === "running" &&
  now - (row.progressAt ?? row.createdAt).getTime() > INTERRUPTED_AFTER_MS
    ? "interrupted"
    : row.state;

const toTableCopy = (row: CopyRow, names: ReadonlyMap<string, string>) =>
  ({
    error: row.error,
    finishedAt: row.finishedAt?.toISOString() ?? null,
    from: { id: row.fromDataSourceId, name: names.get(row.fromDataSourceId) ?? "" },
    id: row.id,
    mode: row.mode,
    startedAt: row.createdAt.toISOString(),
    state: copyStateOf(row, Date.now()),
    tables: row.tables.map((table) => ({
      from: tableName(table.from),
      rows: table.rows,
      skippedForeignKeys: table.skippedForeignKeys,
      to: tableName(table.to),
    })),
    to: { id: row.toDataSourceId, name: names.get(row.toDataSourceId) ?? "" },
  }) satisfies TableCopy;

const sourceNames = async (organizationId: string, ids: readonly string[]) => {
  const rows = await db
    .select({ id: dataSource.id, name: dataSource.name })
    .from(dataSource)
    .where(and(eq(dataSource.organizationId, organizationId), inArray(dataSource.id, [...ids])));

  return new Map(rows.map((row) => [row.id, row.name]));
};

const copyDto = async (row: CopyRow) =>
  toTableCopy(
    row,
    await sourceNames(row.organizationId, [row.fromDataSourceId, row.toDataSourceId]),
  );

const COPYABLE = or(
  eq(crmObject.relationKind, "table"),
  eq(crmObject.relationKind, "partitioned_table"),
);

const selectedObjects = async (
  workspace: WorkspaceContext,
  from: DataSourceRow,
  input: CopyTablesInput,
) => {
  const inSource = and(
    eq(crmObject.organizationId, workspace.organizationId),
    eq(crmObject.dataSourceId, from.id),
    ne(crmObject.drift, "missing"),
    COPYABLE,
  );

  if (input.select.kind === "schema") {
    if (!from.schemas.includes(input.select.schema)) {
      throw badRequest(
        `${from.name} shows the schemas ${from.schemas.join(", ")}: copy one of them.`,
      );
    }

    const rows = await db
      .select()
      .from(crmObject)
      .where(and(inSource, eq(crmObject.sourceSchema, input.select.schema)));

    if (rows.length === 0) {
      throw badRequest(`${from.name}'s schema ${input.select.schema} has no tables to copy.`);
    }

    return rows;
  }

  const refs = new Set(input.select.objects);
  const rows = await db.select().from(crmObject).where(inSource);
  const chosen = rows.filter((row) => refs.has(row.slug) || refs.has(row.id));
  const found = new Set(chosen.flatMap((row) => [row.slug, row.id]));
  const unknown = [...refs].filter((ref) => !found.has(ref));

  if (unknown.length > 0) {
    throw notFound(`${unknown.join(", ")} isn't a table of ${from.name} to copy.`);
  }

  return chosen;
};

const planOf = async (workspace: WorkspaceContext, input: CopyTablesInput) => {
  const from = await requireDataSourceRef(db, workspace.organizationId, input.dataSource);
  const to = await requireDataSourceRef(db, workspace.organizationId, input.target);

  if (!to.schemas.includes(input.targetSchema)) {
    throw badRequest(
      `${to.name} shows the schemas ${to.schemas.join(", ")}: copy into one of them.`,
    );
  }

  const objects = await selectedObjects(workspace, from, input);

  if (from.id === to.id && objects.some((object) => object.sourceSchema === input.targetSchema)) {
    throw badRequest(
      "A table can't be copied onto itself: pick another schema, or another data source.",
    );
  }

  return {
    from,
    objects: objects.toSorted(
      (a, b) =>
        a.sourceSchema.localeCompare(b.sourceSchema) || a.sourceTable.localeCompare(b.sourceTable),
    ),
    targetSchema: input.targetSchema,
    to,
  } satisfies CopyPlan;
};

const accessRefusal = (to: DataSourceRow) =>
  canChangeSchema(to.accessMode)
    ? null
    : `${to.name} doesn't allow schema changes, and a copy makes tables: an admin sets its access to "${ACCESS_MODE_LABELS.schema_write}" in Settings → Data sources.`;

const tablesOf = (plan: CopyPlan) =>
  plan.objects.map((object) => ({ schema: object.sourceSchema, table: object.sourceTable }));

const mappingsOf = (plan: CopyPlan, definitions: readonly TableDefinition[]) =>
  definitions.map(
    (definition) =>
      ({
        definition,
        target: { schema: plan.targetSchema, table: definition.source.table },
      }) satisfies CopyMapping,
  );

const inTarget = (target: Pick<TransactionScope, "query">, plan: CopyPlan) =>
  existingTables(
    target,
    plan.targetSchema,
    plan.objects.map((object) => object.sourceTable),
  );

const emptyRefusal = (input: CopyTablesInput, plan: CopyPlan, existing: ReadonlySet<string>) =>
  input.mode === "into_empty" && existing.size > 0
    ? `${plan.to.name}'s schema ${plan.targetSchema} already has ${[...existing].join(", ")}: copy and replace drops them first.`
    : null;

const twoBridgesRefusal = (plan: CopyPlan) =>
  plan.from.bridgeId !== null &&
  plan.to.bridgeId !== null &&
  plan.from.bridgeId !== plan.to.bridgeId
    ? `${plan.from.name} and ${plan.to.name} are on two computers: a copy runs on the one computer it involves, so copy through a cloud source.`
    : null;

const checkedPlan = async (workspace: WorkspaceContext, input: CopyTablesInput) => {
  const plan = await planOf(workspace, input);
  const [fromHandle, toHandle] = await Promise.all([openSource(plan.from), openSource(plan.to)]);
  const definitions = await fromHandle.read((scope) => readTableDefinitions(scope, tablesOf(plan)));
  const existing = await toHandle.read((scope) => inTarget(scope, plan));
  const access = accessRefusal(plan.to);

  const conflicting =
    twoBridgesRefusal(plan) ??
    emptyRefusal(input, plan, existing) ??
    definitions.map(unsupportedTypeOf).find((problem) => problem !== null) ??
    null;

  return { access, conflicting, existing, plan };
};

export const planTableCopy = async (workspace: WorkspaceContext, input: CopyTablesInput) => {
  const { access, conflicting, existing, plan } = await checkedPlan(workspace, input);

  return {
    refusal: access ?? conflicting,
    tables: plan.objects.map((object) => ({
      approxRows: object.approxRows,
      from: `${object.sourceSchema}.${object.sourceTable}`,
      replaces: existing.has(object.sourceTable),
      to: `${plan.targetSchema}.${object.sourceTable}`,
    })),
  };
};

const progressWriter = (copyId: string, tables: CopiedTable[]) => {
  let written = 0;

  const save = async () => {
    written = Date.now();

    try {
      await db
        .update(tableCopy)
        .set({ progressAt: new Date(), tables: tables.map((table) => ({ ...table })) })
        .where(eq(tableCopy.id, copyId));
    } catch (error) {
      console.warn("[copy] progress wasn't saved", error);
    }
  };

  return {
    onRows: async (index: number, rows: number) => {
      const table = tables[index];

      if (table) {
        table.rows = rows;
      }

      if (rows === 0 || Date.now() - written >= PROGRESS_EVERY_MS) {
        await save();
      }
    },
    save,
  };
};

const finishCopy = async (copyId: string, tables: CopiedTable[], error: string | null) => {
  await db
    .update(tableCopy)
    .set({ error, finishedAt: new Date(), state: error === null ? "succeeded" : "failed", tables })
    .where(and(eq(tableCopy.id, copyId), eq(tableCopy.state, "running")));
};

type DirectHandle = Extract<SourceHandle, { kind: "direct" }>;

const copyRows = async (
  input: CopyTablesInput,
  plan: CopyPlan,
  handles: { from: DirectHandle; to: DirectHandle },
  copy: { id: string; tables: CopiedTable[] },
) => {
  const { tables } = copy;
  const progress = progressWriter(copy.id, tables);

  const statements = await handles.from.session((source) =>
    inSnapshot(source, async () => {
      const definitions = await readTableDefinitions(sideScope(source), tablesOf(plan));
      const unsupported = definitions.map(unsupportedTypeOf).find((problem) => problem !== null);

      if (unsupported) {
        throw badRequest(unsupported);
      }

      const mappings = mappingsOf(plan, definitions);

      return await handles.to.session(async (target) => {
        const existing = await inTarget(sideScope(target), plan);
        const refusal = emptyRefusal(input, plan, existing);

        if (refusal !== null) {
          throw conflict(refusal);
        }

        const enums = definitions.flatMap((definition) =>
          definition.columns.flatMap((column) => [column.elem_name ?? column.type_name]),
        );

        const planned = copyStatements(mappings, {
          dropFirst: input.mode === "replace" ? existing : new Set(),
          enumsThere: await existingTypes(sideScope(target), plan.targetSchema, enums),
        });

        for (const [index, skipped] of planned.skippedForeignKeys.entries()) {
          const table = tables[index];

          if (table) {
            table.skippedForeignKeys = skipped;
          }
        }

        await runCopy(source, target, { mappings, onRows: progress.onRows, statements: planned });

        return [...planned.before, ...planned.after];
      });
    }),
  );

  await progress.save();

  return statements;
};

const syncCopied = async (to: DataSourceRow) => {
  try {
    await syncRecorded(to);
  } catch (error) {
    console.warn(`[copy] ${to.name} wasn't synced after the copy`, error);
  }
};

const copiedEntry = (
  names: { from: { name: string }; targetSchema: string; to: { name: string } },
  count: number,
  statements: string[],
) => ({
  body: {
    kind: "schema_changed" as const,
    statements,
    summary: `Copied ${pluralize(count, "table")} from ${names.from.name} to ${names.to.name} (${names.targetSchema})`,
  },
  objectId: null,
  recordId: null,
});

const sideOf = (handle: SourceHandle) =>
  (handle.kind === "bridged"
    ? { kind: "bridge", login: handle.begin.login }
    : { kind: "remote" }) satisfies CopySide;

const handToBridge = async (
  workspace: WorkspaceContext,
  input: CopyTablesInput,
  plan: CopyPlan,
  handles: { from: SourceHandle; to: SourceHandle },
  copy: { id: string; tables: CopiedTable[] },
) => {
  const runner = handles.from.kind === "bridged" ? handles.from : handles.to;

  if (runner.kind !== "bridged") {
    throw new Error("A copy handed to a bridge has a local side.");
  }

  const definitions = await handles.from.read((scope) =>
    readTableDefinitions(scope, tablesOf(plan)),
  );

  const unsupported = definitions.map(unsupportedTypeOf).find((problem) => problem !== null);

  if (unsupported) {
    throw badRequest(unsupported);
  }

  const mappings = mappingsOf(plan, definitions);
  const existing = await handles.to.read((scope) => inTarget(scope, plan));
  const refusal = emptyRefusal(input, plan, existing);

  if (refusal !== null) {
    throw conflict(refusal);
  }

  const enums = definitions.flatMap((definition) =>
    definition.columns.flatMap((column) => [column.elem_name ?? column.type_name]),
  );

  const planned = copyStatements(mappings, {
    dropFirst: input.mode === "replace" ? existing : new Set(),
    enumsThere: await handles.to.read((scope) => existingTypes(scope, plan.targetSchema, enums)),
  });

  const tables = copy.tables.map((table, index) => ({
    ...table,
    skippedForeignKeys: planned.skippedForeignKeys[index] ?? [],
  }));

  const stamp = stampOf(workspace);

  await db
    .update(tableCopy)
    .set({
      onBridge: {
        actor: stamp.actor,
        agentSessionId: stamp.agentSessionId,
        statements: [...planned.before, ...planned.after],
      },
      progressAt: new Date(),
      tables,
    })
    .where(eq(tableCopy.id, copy.id));

  await runner.runCopy({
    after: planned.after,
    before: planned.before,
    copy: copy.id,
    source: sideOf(handles.from),
    statementTimeoutMs: COPY_STATEMENT_TIMEOUT_MS,
    tables: mappings.map(copyCommandsOf),
    target: sideOf(handles.to),
  } satisfies CopyJob);
};

const runTableCopy = async (
  workspace: WorkspaceContext,
  input: CopyTablesInput,
  plan: CopyPlan,
  copyId: string,
) => {
  const tables = plan.objects.map(
    (object) =>
      ({
        from: { schema: object.sourceSchema, table: object.sourceTable },
        rows: null,
        skippedForeignKeys: [],
        to: { schema: plan.targetSchema, table: object.sourceTable },
      }) satisfies CopiedTable,
  );

  try {
    const [from, to] = await Promise.all([openSource(plan.from), openSource(plan.to)]);

    if (from.kind === "bridged" || to.kind === "bridged") {
      await handToBridge(workspace, input, plan, { from, to }, { id: copyId, tables });

      return;
    }

    const statements = await copyRows(input, plan, { from, to }, { id: copyId, tables });
    await syncCopied(plan.to);
    await logBestEffort(workspace, [copiedEntry(plan, tables.length, statements)], "a table copy");
    await finishCopy(copyId, tables, null);
  } catch (error) {
    console.error("[copy] a table copy failed", error);
    const message = error instanceof Error ? error.message : "The copy failed.";
    await finishCopy(copyId, tables, `Nothing was copied: ${message}`);
  }
};

export const startTableCopy = async (workspace: WorkspaceContext, input: CopyTablesInput) => {
  const { access, conflicting, plan } = await checkedPlan(workspace, input);

  if (access !== null) {
    throw forbidden(access);
  }

  if (conflicting !== null) {
    throw conflict(conflicting);
  }

  const [row] = await db
    .insert(tableCopy)
    .values({
      fromDataSourceId: plan.from.id,
      mode: input.mode,
      organizationId: workspace.organizationId,
      startedBy: workspace.userId,
      tables: plan.objects.map((object) => ({
        from: { schema: object.sourceSchema, table: object.sourceTable },
        rows: null,
        skippedForeignKeys: [],
        to: { schema: plan.targetSchema, table: object.sourceTable },
      })),
      toDataSourceId: plan.to.id,
    })
    .returning();

  if (!row) {
    throw new Error("The copy wasn't recorded.");
  }

  startBackground(() => runTableCopy(workspace, input, plan, row.id), "table copy");

  return { copy: await copyDto(row) };
};

export const getTableCopy = async (workspace: WorkspaceContext, copyId: string) => {
  const row = await db.query.tableCopy.findFirst({
    where: { id: copyId, organizationId: workspace.organizationId },
  });

  if (!row) {
    throw notFound("No such table copy in this workspace.");
  }

  return { copy: await copyDto(row) };
};

const reportRefusal = (status: number, message: string) =>
  ({ kind: "refused", message, status }) as const;

const withRows = (tables: readonly CopiedTable[], rows: readonly (number | null)[]) =>
  tables.map((table, index) => ({ ...table, rows: rows[index] ?? table.rows }));

const finishBridged = async (
  copy: CopyRow & { onBridge: NonNullable<CopyRow["onBridge"]> },
  sides: { from: DataSourceRow; to: DataSourceRow },
  report: Extract<CopyReport, { kind: "finished" }>,
) => {
  const tables = withRows(copy.tables, report.rows);

  if (report.error !== null) {
    await finishCopy(copy.id, tables, `Nothing was copied: ${report.error}`);

    return;
  }

  await syncCopied(sides.to);
  const [target] = copy.tables;

  await logStampedBestEffort(
    {
      actor: copy.onBridge.actor,
      agentSessionId: copy.onBridge.agentSessionId,
      organizationId: copy.organizationId,
      userId: copy.startedBy,
    },
    [
      copiedEntry(
        { ...sides, targetSchema: target?.to.schema ?? "" },
        tables.length,
        copy.onBridge.statements,
      ),
    ],
    "a table copy",
  );

  await finishCopy(copy.id, tables, null);
};

/**
 * What the bridge running a copy says of it: it asks for the other side's login (a cloud
 * source's, sent only to it, only while the copy runs), reports rows, then how it ended. Only the
 * bridge of one of the copy's sources may, and only while it runs.
 */
export const reportBridgedCopy = async (bridgeRow: BridgeRow, report: CopyReport) => {
  const copy = await db.query.tableCopy.findFirst({
    where: { id: report.copy, organizationId: bridgeRow.organizationId },
  });

  const [from, to] = await Promise.all(
    [copy?.fromDataSourceId, copy?.toDataSourceId].map((id) =>
      id === undefined
        ? undefined
        : db.query.dataSource.findFirst({
            where: { id, organizationId: bridgeRow.organizationId },
          }),
    ),
  );

  const onBridge = copy?.onBridge ?? null;

  if (
    copy === undefined ||
    onBridge === null ||
    from === undefined ||
    to === undefined ||
    (from.bridgeId !== bridgeRow.id && to.bridgeId !== bridgeRow.id)
  ) {
    return reportRefusal(404, "No such copy runs on this bridge.");
  }

  if (copy.state !== "running") {
    return reportRefusal(409, "This copy has already ended.");
  }

  switch (report.kind) {
    case "login": {
      const remote = [from, to].find((side) => side.bridgeId === null);

      return remote === undefined
        ? reportRefusal(400, "Both sides of this copy are on this bridge's computer.")
        : ({ kind: "login", login: await remoteLoginOf(remote) } as const);
    }

    case "progress": {
      await db
        .update(tableCopy)
        .set({ progressAt: new Date(), tables: withRows(copy.tables, report.rows) })
        .where(eq(tableCopy.id, copy.id));

      return { kind: "done" } as const;
    }

    case "finished": {
      await finishBridged({ ...copy, onBridge }, { from, to }, report);

      return { kind: "done" } as const;
    }

    default: {
      throw report satisfies never;
    }
  }
};
