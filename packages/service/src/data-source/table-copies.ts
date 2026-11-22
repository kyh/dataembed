import type { CopyTablesInput, TableCopy } from "@repo/contract/data-source/table-copy-schema";
import { ACCESS_MODE_LABELS, canChangeSchema } from "@repo/contract/data-source/data-source-schema";
import { pluralize } from "@repo/contract/text";
import { and, eq, inArray, ne, or } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import type { CopiedTable } from "@repo/db/drizzle-schema";
import { crmObject, dataSource, tableCopy } from "@repo/db/drizzle-schema";

import type { CopyMapping, TableDefinition } from "../postgres/table-copy";
import {
  copyStatements,
  existingTables,
  existingTypes,
  inSnapshot,
  readTableDefinitions,
  runCopy,
  unsupportedTypeOf,
} from "../postgres/table-copy";
import type { DataSourceSql } from "../postgres/pool-cache";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { logBestEffort } from "../activity/activity-log";
import { startBackground } from "../background";
import type { DataSourceRow, ObjectRow } from "../crm/dto";
import { badRequest, conflict, forbidden, notFound } from "../crm/errors";
import { requireDataSourceRef } from "../crm/metadata";
import { openSource } from "./sources";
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
  row.state === "running" && now - row.createdAt.getTime() > INTERRUPTED_AFTER_MS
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

const inTarget = (target: DataSourceSql, plan: CopyPlan) =>
  existingTables(
    target,
    plan.targetSchema,
    plan.objects.map((object) => object.sourceTable),
  );

const emptyRefusal = (input: CopyTablesInput, plan: CopyPlan, existing: ReadonlySet<string>) =>
  input.mode === "into_empty" && existing.size > 0
    ? `${plan.to.name}'s schema ${plan.targetSchema} already has ${[...existing].join(", ")}: copy and replace drops them first.`
    : null;

const checkedPlan = async (workspace: WorkspaceContext, input: CopyTablesInput) => {
  const plan = await planOf(workspace, input);
  const [fromHandle, toHandle] = await Promise.all([openSource(plan.from), openSource(plan.to)]);

  const definitions = await fromHandle.session((source) =>
    inSnapshot(source, () => readTableDefinitions(source, tablesOf(plan))),
  );

  const existing = await toHandle.session((target) => inTarget(target, plan));
  const access = accessRefusal(plan.to);

  const conflicting =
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
        .set({ tables: tables.map((table) => ({ ...table })) })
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
    .where(eq(tableCopy.id, copyId));
};

const copyRows = async (
  input: CopyTablesInput,
  plan: CopyPlan,
  copyId: string,
  tables: CopiedTable[],
) => {
  const [fromHandle, toHandle] = await Promise.all([openSource(plan.from), openSource(plan.to)]);
  const progress = progressWriter(copyId, tables);

  const statements = await fromHandle.session((source) =>
    inSnapshot(source, async () => {
      const definitions = await readTableDefinitions(source, tablesOf(plan));
      const unsupported = definitions.map(unsupportedTypeOf).find((problem) => problem !== null);

      if (unsupported) {
        throw badRequest(unsupported);
      }

      const mappings = mappingsOf(plan, definitions);

      return await toHandle.session(async (target) => {
        const existing = await inTarget(target, plan);
        const refusal = emptyRefusal(input, plan, existing);

        if (refusal !== null) {
          throw conflict(refusal);
        }

        const enums = definitions.flatMap((definition) =>
          definition.columns.flatMap((column) => [column.elem_name ?? column.type_name]),
        );

        const planned = copyStatements(mappings, {
          dropFirst: input.mode === "replace" ? existing : new Set(),
          enumsThere: await existingTypes(target, plan.targetSchema, enums),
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
    const statements = await copyRows(input, plan, copyId, tables);

    try {
      await syncRecorded(plan.to);
    } catch (error) {
      console.warn(`[copy] ${plan.to.name} wasn't synced after the copy`, error);
    }

    await finishCopy(copyId, tables, null);

    await logBestEffort(
      workspace,
      [
        {
          body: {
            kind: "schema_changed",
            statements,
            summary: `Copied ${pluralize(tables.length, "table")} from ${plan.from.name} to ${plan.to.name} (${plan.targetSchema})`,
          },
          objectId: null,
          recordId: null,
        },
      ],
      "a table copy",
    );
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
