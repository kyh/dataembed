/**
 * Data sources: the workspace's own database plus any it connects. Connecting tests first and
 * stores the kind's settings (`connection`) apart from its credentials, which are sealed
 * (AES-256-GCM, bound to the row) and never leave the server — every response goes through
 * `toDataSource`, which reports only `secretsSet`. A new connection always comes with its
 * credentials (`updateConnection`): stored ones are never sent to a host other than the one they
 * were entered for. Changing the connection bumps `secret_version`, retiring the old pool. Sources
 * are named by id or name.
 */
import { randomUUID } from "node:crypto";

import type {
  CreateDataSourceInput,
  DataSource,
  IntrospectInput,
  IntrospectedTable,
  TestConnectionResult,
  UpdateConnectionInput,
  UpdateDataSourceInput,
} from "@repo/contract/data-source/data-source-schema";
import { storedPartsOf } from "@repo/contract/data-source/kinds";
import { nameKey } from "@repo/contract/workspace/display-name";
import { and, count, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { crmObject, dataSource, recordWriteIntent } from "@repo/db/drizzle-schema";
import { ORPCError } from "@orpc/server";

import type { IntrospectedTableDetail } from "../datasource/source";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { assertScope, hasScope, isWorkspaceAdmin } from "../workspace/workspace-context";
import type { DataSourceRow } from "./dto";
import { toDataSource } from "./dto";
import { badRequest, conflict } from "./errors";
import { requireDataSourceRef } from "./metadata";
import { dataSourceNameTaken, NAME_INDEXES, violatesIndex } from "./names";
import {
  canOpenSecrets,
  evictSource,
  isConnectableSource,
  openSource,
  sealSecrets,
  testConnection,
} from "./sources";

/**
 * Per data source of the workspace (or only the source `only`): its objects, and its writes still
 * being recorded (their `record_write_intent` rows, see `bookkeeping-recovery.ts`: few, each
 * booked or dropped by the workspace's next sweep that can reach its database).
 */
const countsOf = async (organizationId: string, only?: string) => {
  const ofSources = and(
    eq(crmObject.organizationId, organizationId),
    only === undefined ? undefined : eq(crmObject.dataSourceId, only),
  );
  const [objects, pending] = await Promise.all([
    db
      .select({ dataSourceId: crmObject.dataSourceId, total: count() })
      .from(crmObject)
      .where(ofSources)
      .groupBy(crmObject.dataSourceId),
    db
      .select({ dataSourceId: crmObject.dataSourceId, total: count() })
      .from(recordWriteIntent)
      .innerJoin(
        crmObject,
        and(
          eq(crmObject.organizationId, recordWriteIntent.organizationId),
          eq(crmObject.id, recordWriteIntent.objectId),
        ),
      )
      .where(and(eq(recordWriteIntent.organizationId, organizationId), ofSources))
      .groupBy(crmObject.dataSourceId),
  ]);
  const objectCounts = new Map(objects.map((row) => [row.dataSourceId, row.total]));
  const pendingCounts = new Map(pending.map((row) => [row.dataSourceId, row.total]));
  return (dataSourceId: string) => ({
    objects: objectCounts.get(dataSourceId) ?? 0,
    pendingWrites: pendingCounts.get(dataSourceId) ?? 0,
  });
};

/**
 * Whether the caller may see where data sources connect: whoever may replace a connection, an
 * owner or admin whose call may manage credentials (people signed in and the copilot hold every
 * scope, so an admin's app is unchanged).
 */
const seesConnection = (workspace: WorkspaceContext) => ({
  connection: isWorkspaceAdmin(workspace) && hasScope(workspace, "credentials:manage"),
});

const dto = async (row: DataSourceRow, workspace: WorkspaceContext): Promise<DataSource> => {
  const counts = await countsOf(row.organizationId, row.id);
  return toDataSource(row, counts(row.id), seesConnection(workspace));
};

/** The workspace's data sources; connection fields as `seesConnection` allows. */
export const listDataSources = async (workspace: WorkspaceContext) => {
  const [rows, counts] = await Promise.all([
    db.query.dataSource.findMany({
      orderBy: { createdAt: "asc" },
      where: { organizationId: workspace.organizationId },
    }),
    countsOf(workspace.organizationId),
  ]);
  return {
    dataSources: rows.map((row) => toDataSource(row, counts(row.id), seesConnection(workspace))),
  };
};

/** One data source (by id or name); connection fields as `seesConnection` allows. */
export const getDataSource = async (workspace: WorkspaceContext, ref: string) => {
  const row = await requireDataSourceRef(db, workspace.organizationId, ref);
  return { dataSource: await dto(row, workspace) };
};

/** A source people connected (by id or name); BAD_REQUEST for one dataembed makes. */
const requireConnected = async (workspace: WorkspaceContext, ref: string) => {
  const row = await requireDataSourceRef(db, workspace.organizationId, ref);
  if (!isConnectableSource(row)) {
    throw badRequest("The workspace database is managed by dataembed and can't be changed.");
  }
  return row;
};

const assertConnects = (result: TestConnectionResult) => {
  if (!result.ok) {
    throw new ORPCError("BAD_REQUEST", { data: { kind: result.kind }, message: result.message });
  }
};

/**
 * CONFLICT when another source of the workspace has the name (as names compare, `names.ts`):
 * checked before the connection is tested, and enforced against a concurrent writer by the
 * unique index on `name_key` (`storingName`).
 */
const assertNameFree = async (organizationId: string, name: string, exceptId?: string) => {
  const existing = await db.query.dataSource.findFirst({
    columns: { id: true },
    where: { nameKey: nameKey(name), organizationId },
  });
  if (existing && existing.id !== exceptId) {
    throw dataSourceNameTaken(name);
  }
};

/** Runs a write that stores `name`, turning a concurrent writer's taking it into CONFLICT. */
const storingName = async <T>(name: string, write: () => Promise<T>) => {
  try {
    return await write();
  } catch (error) {
    throw violatesIndex(error, NAME_INDEXES.dataSource) ? dataSourceNameTaken(name) : error;
  }
};

/** Connects a database: test, then store its settings, with its credentials sealed. */
export const createDataSource = async (
  workspace: WorkspaceContext,
  input: CreateDataSourceInput,
) => {
  await assertNameFree(workspace.organizationId, input.name);
  assertConnects(await testConnection(input));
  const id = randomUUID();
  const { connection, credentials } = storedPartsOf(input.connection);
  const [row] = await storingName(input.name, () =>
    db
      .insert(dataSource)
      .values({
        accessMode: input.accessMode,
        checkedAt: new Date(),
        connection,
        id,
        kind: input.connection.kind,
        name: input.name,
        nameKey: nameKey(input.name),
        organizationId: workspace.organizationId,
        schemas: input.schemas,
        secrets: sealSecrets(credentials, workspace.organizationId, id),
        status: "ok",
      })
      .returning(),
  );
  if (!row) {
    throw new Error("Inserting the data source returned no row.");
  }
  return { dataSource: toDataSource(row, { objects: 0, pendingWrites: 0 }, { connection: true }) };
};

/**
 * The name, schemas and access mode an update leaves a source with: each one `input` gives, else
 * the stored one. A new name another source has is CONFLICT (`assertNameFree`).
 */
const settingsAfter = async (row: DataSourceRow, input: UpdateDataSourceInput) => {
  const name = input.name ?? row.name;
  if (name !== row.name) {
    await assertNameFree(row.organizationId, name, row.id);
  }
  return {
    accessMode: input.accessMode ?? row.accessMode,
    name,
    nameKey: nameKey(name),
    schemas: input.schemas ?? row.schemas,
  };
};

/**
 * Saves `changes` on a connected source, a concurrent writer taking its name being CONFLICT. So is
 * a connection saved since `row` was read: writing the version it wrote would keep alive the pool
 * opened under that version, on the settings this save replaces.
 */
const saveSource = async (
  workspace: WorkspaceContext,
  row: DataSourceRow,
  changes: Partial<typeof dataSource.$inferInsert> & { name: string },
) => {
  const [updated] = await storingName(changes.name, () =>
    db
      .update(dataSource)
      .set(changes)
      .where(
        and(
          eq(dataSource.organizationId, workspace.organizationId),
          eq(dataSource.id, row.id),
          eq(dataSource.secretVersion, row.secretVersion),
        ),
      )
      .returning(),
  );
  if (!updated) {
    throw conflict(`"${row.name}" changed while this was saving, so nothing was saved. Try again.`);
  }
  return updated;
};

/**
 * Renames a connected source or changes its schemas or access mode (each call opens the source
 * from the row). The connection itself changes with `updateConnection`.
 */
export const updateDataSource = async (
  workspace: WorkspaceContext,
  input: UpdateDataSourceInput,
) => {
  const row = await requireConnected(workspace, input.dataSource);
  const updated = await saveSource(workspace, row, await settingsAfter(row, input));
  return { dataSource: await dto(updated, workspace) };
};

/**
 * Points a connected source at a new connection (its settings, its credentials), with any of
 * `updateDataSource`'s settings (which need `settings:manage` too, as there) in the same save: all
 * of it or nothing. The credentials always come with it — stored ones are never sent to another
 * host — and the new connection is tested, with the access it will have, before anything is
 * saved; then the credentials are sealed, the secret version bumped and the old pool evicted.
 */
export const updateConnection = async (
  workspace: WorkspaceContext,
  input: UpdateConnectionInput,
) => {
  const row = await requireConnected(workspace, input.dataSource);
  if (input.accessMode !== undefined || input.name !== undefined || input.schemas !== undefined) {
    assertScope(workspace, "settings:manage");
  }
  if (input.connection.kind !== row.kind) {
    throw badRequest("A data source's connection keeps its kind: connect a new source instead.");
  }
  const settings = await settingsAfter(row, input);
  assertConnects(
    await testConnection({ accessMode: settings.accessMode, connection: input.connection }),
  );
  const { connection, credentials } = storedPartsOf(input.connection);
  const updated = await saveSource(workspace, row, {
    ...settings,
    checkedAt: new Date(),
    connection,
    lastError: null,
    secretVersion: row.secretVersion + 1,
    secrets: sealSecrets(credentials, workspace.organizationId, row.id),
    status: "ok",
  });
  // What the old settings opened; the next call opens anew under the new secret version.
  evictSource(row);
  return { dataSource: await dto(updated, workspace) };
};

/** Disconnects a source: its objects, views and overlay values go; the database is untouched. */
export const deleteDataSource = async (workspace: WorkspaceContext, ref: string) => {
  const row = await requireConnected(workspace, ref);
  await db
    .delete(dataSource)
    .where(and(eq(dataSource.organizationId, workspace.organizationId), eq(dataSource.id, row.id)));
  evictSource(row);
  return { deleted: true };
};

const recordCheck = async (row: DataSourceRow, result: TestConnectionResult) => {
  await db
    .update(dataSource)
    .set({
      checkedAt: new Date(),
      lastError: result.ok ? null : result.message,
      status: result.ok ? "ok" : "error",
    })
    .where(eq(dataSource.id, row.id));
};

/** Tests a stored source's connection; credentials that no longer open are a failed test. */
const testStored = async (row: DataSourceRow): Promise<TestConnectionResult> => {
  if (!canOpenSecrets(row)) {
    return {
      kind: "auth",
      message: "The stored credentials can't be read anymore. Enter them again.",
      ok: false,
    };
  }
  return await openSource(row).reader.test();
};

/** Tests a stored source's connection (by id or name), recording the outcome on it. */
export const testDataSource = async (
  workspace: WorkspaceContext,
  ref: string,
): Promise<TestConnectionResult> => {
  const row = await requireDataSourceRef(db, workspace.organizationId, ref);
  const result = await testStored(row);
  await recordCheck(row, result);
  return result;
};

/**
 * Introspects a source's schemas with full column detail (the workspace database's `schemas` is
 * its own schema).
 */
export const introspectDetail = async (row: DataSourceRow) => {
  const tables = await openSource(row).reader.introspect(row.schemas);
  await db.update(dataSource).set({ introspectedAt: new Date() }).where(eq(dataSource.id, row.id));
  return tables;
};

export const tableKey = (schema: string, table: string) => `${schema}\u0000${table}`;

const toIntrospectedTable = (
  table: IntrospectedTableDetail,
  importedObjectId: string | null,
): IntrospectedTable => ({
  approxRows: table.approxRows,
  columns: table.columns.map((column) => ({
    attributeType: column.attributeType,
    isArray: column.isArray,
    isGenerated: column.isGenerated,
    isNullable: column.isNullable,
    isPrimaryKey: column.isPrimaryKey,
    name: column.name,
    references: column.references,
    sourceType: column.sourceType,
  })),
  comment: table.comment,
  importedObjectId,
  kind: table.kind,
  name: table.name,
  primaryKey: table.primaryKey,
  privileges: table.privileges,
  schema: table.schema,
});

/**
 * The tables a source exposes (only those `input.tables` names, when it names some), each marked
 * with the object it is imported as (if any). It lists every table and column of the database,
 * including ones never imported.
 */
export const introspectDataSource = async (workspace: WorkspaceContext, input: IntrospectInput) => {
  const row = await requireDataSourceRef(db, workspace.organizationId, input.dataSource);
  const wanted = input.tables
    ? new Set(input.tables.map((table) => tableKey(table.schema, table.table)))
    : null;
  const [tables, objects] = await Promise.all([
    introspectDetail(row),
    db
      .select({ id: crmObject.id, schema: crmObject.sourceSchema, table: crmObject.sourceTable })
      .from(crmObject)
      .where(
        and(
          eq(crmObject.organizationId, workspace.organizationId),
          eq(crmObject.dataSourceId, row.id),
        ),
      ),
  ]);
  const imported = new Map(
    objects.map((object) => [tableKey(object.schema, object.table), object.id]),
  );
  return {
    tables: tables.flatMap((table) => {
      const key = tableKey(table.schema, table.name);
      return wanted && !wanted.has(key)
        ? []
        : [toIntrospectedTable(table, imported.get(key) ?? null)];
    }),
  };
};
