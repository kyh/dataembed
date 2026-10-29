/**
 * Data sources: the workspace's managed database plus any Postgres it connects. Connecting tests
 * first and stores the password sealed (AES-256-GCM, bound to the row); the password never
 * leaves the server — every response goes through `toDataSource`, which reports only
 * `hasPassword`. A new endpoint always comes with its password (`updateConnection`): the stored one
 * is never sent to a host other than the one it was entered for. Changing the connection bumps
 * `secret_version`, retiring the old pool. Sources are named by id or name.
 */
import { randomUUID } from "node:crypto";

import type {
  ConnectionInput,
  CreateDataSourceInput,
  DataSource,
  IntrospectInput,
  IntrospectedTable,
  TestConnectionResult,
  UpdateConnectionInput,
  UpdateDataSourceInput,
} from "@repo/contract/data-source/data-source-schema";
import { nameKey } from "@repo/contract/workspace/display-name";
import { and, count, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { crmObject, dataSource, recordWriteIntent } from "@repo/db/drizzle-schema";
import { ORPCError } from "@orpc/server";

import { sealSecret } from "../crypto/secret-box";
import type { IntrospectedTableDetail } from "../datasource/adapter";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { assertScope, hasScope, isWorkspaceAdmin } from "../workspace/workspace-context";
import {
  adapterForConnection,
  adapterForDataSource,
  canOpenSecret,
  closeDataSourcePool,
  dataSourceSecretAad,
} from "./adapters";
import type { DataSourceRow } from "./dto";
import { toDataSource } from "./dto";
import { badRequest } from "./errors";
import { requireDataSourceRef } from "./metadata";
import { dataSourceNameTaken, NAME_INDEXES, violatesIndex } from "./names";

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

const requireConnected = async (workspace: WorkspaceContext, ref: string) => {
  const row = await requireDataSourceRef(db, workspace.organizationId, ref);
  if (row.kind === "managed") {
    throw badRequest("The workspace database is managed by dataembed and can't be changed.");
  }
  return row;
};

/**
 * Tests connection details on a throwaway pool; nothing is stored. The procedures that reach here
 * count it against the person's connection limit (`RATE_LIMITS.connection`).
 */
export const testConnection = async (
  connection: ConnectionInput,
): Promise<TestConnectionResult> => {
  const adapter = adapterForConnection(connection);
  try {
    return await adapter.test();
  } finally {
    await adapter.close();
  }
};

const assertConnects = (result: TestConnectionResult) => {
  if (!result.ok) {
    throw new ORPCError("BAD_REQUEST", { data: { kind: result.kind }, message: result.message });
  }
};

const seal = (password: string, organizationId: string, id: string) => {
  if (password === "") {
    return null;
  }
  try {
    return sealSecret(password, dataSourceSecretAad(organizationId, id));
  } catch (error) {
    throw new ORPCError("PRECONDITION_FAILED", {
      cause: error,
      message:
        "This server has no encryption key (DATA_ENCRYPTION_KEY or BETTER_AUTH_SECRET), so it can't store passwords.",
    });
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

/** Connects a Postgres database: test, then store with the password sealed. */
export const createDataSource = async (
  workspace: WorkspaceContext,
  input: CreateDataSourceInput,
) => {
  await assertNameFree(workspace.organizationId, input.name);
  assertConnects(await testConnection(input));
  const id = randomUUID();
  const [row] = await storingName(input.name, () =>
    db
      .insert(dataSource)
      .values({
        accessMode: input.accessMode,
        checkedAt: new Date(),
        database: input.database,
        host: input.host,
        id,
        kind: "postgres",
        name: input.name,
        nameKey: nameKey(input.name),
        organizationId: workspace.organizationId,
        port: input.port,
        schemas: input.schemas,
        secret: seal(input.password, workspace.organizationId, id),
        sslMode: input.sslMode,
        status: "ok",
        username: input.username,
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

/** Saves `changes` on a connected source, a concurrent writer taking its name being CONFLICT. */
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
        and(eq(dataSource.organizationId, workspace.organizationId), eq(dataSource.id, row.id)),
      )
      .returning(),
  );
  if (!updated) {
    throw new Error("Updating the data source returned no row.");
  }
  return updated;
};

/**
 * Renames a connected source or changes its schemas or access mode (each call's adapter reads it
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
 * Points a connected source at a new endpoint or user, with any of `updateDataSource`'s settings
 * (which need `settings:manage` too, as there) in the same save: all of it or nothing. The
 * password always comes with it — the stored one is never sent to another host — and the new
 * connection is tested, with the settings it will have, before anything is saved; then the
 * password is sealed, the secret version bumped and the old pool closed.
 */
export const updateConnection = async (
  workspace: WorkspaceContext,
  input: UpdateConnectionInput,
) => {
  const row = await requireConnected(workspace, input.dataSource);
  if (input.accessMode !== undefined || input.name !== undefined || input.schemas !== undefined) {
    assertScope(workspace, "settings:manage");
  }
  const settings = await settingsAfter(row, input);
  assertConnects(
    await testConnection({
      accessMode: settings.accessMode,
      database: input.database,
      host: input.host,
      password: input.password,
      port: input.port,
      schemas: settings.schemas,
      sslMode: input.sslMode,
      username: input.username,
    }),
  );
  const updated = await saveSource(workspace, row, {
    ...settings,
    checkedAt: new Date(),
    database: input.database,
    host: input.host,
    lastError: null,
    port: input.port,
    secret: seal(input.password, workspace.organizationId, row.id),
    secretVersion: row.secretVersion + 1,
    sslMode: input.sslMode,
    status: "ok",
    username: input.username,
  });
  // The old settings' pool; the next call opens one under the new secret version.
  closeDataSourcePool(row);
  return { dataSource: await dto(updated, workspace) };
};

/** Disconnects a source: its objects, views and overlay values go; the database is untouched. */
export const deleteDataSource = async (workspace: WorkspaceContext, ref: string) => {
  const row = await requireConnected(workspace, ref);
  await db
    .delete(dataSource)
    .where(and(eq(dataSource.organizationId, workspace.organizationId), eq(dataSource.id, row.id)));
  closeDataSourcePool(row);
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

/** Tests a stored source's connection; a password that no longer decrypts is a failed test. */
const testStored = async (row: DataSourceRow): Promise<TestConnectionResult> => {
  if (!canOpenSecret(row)) {
    return {
      kind: "auth",
      message: "The stored password can't be read anymore. Enter it again.",
      ok: false,
    };
  }
  return await adapterForDataSource(row).test();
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

/** The schemas a source exposes (the managed source: its own schema). */
const schemasOf = (row: DataSourceRow) =>
  row.kind === "managed" && row.managedSchema ? [row.managedSchema] : row.schemas;

/** Introspects a source's schemas with full column detail. */
export const introspectDetail = async (row: DataSourceRow) => {
  const tables = await adapterForDataSource(row).introspect(schemasOf(row));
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
    pgType: column.pgType,
    references: column.references,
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
