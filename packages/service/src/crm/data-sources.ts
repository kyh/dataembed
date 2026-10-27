/**
 * Data sources: the workspace's managed database plus any Postgres it connects. Connecting tests
 * first and stores the password sealed (AES-256-GCM, bound to the row); the password never
 * leaves the server — every response goes through `toDataSource`, which reports only
 * `hasPassword`. Changing connection settings bumps `secret_version`, retiring the old pool.
 */
import { randomUUID } from "node:crypto";

import type {
  CreateDataSourceInput,
  DataSource,
  IntrospectedTable,
  TestConnectionResult,
  TestDataSourceInput,
  UpdateDataSourceInput,
} from "@repo/contract/data-source/data-source-schema";
import { and, count, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { crmObject, dataSource, recordWriteIntent } from "@repo/db/drizzle-schema";
import { ORPCError } from "@orpc/server";

import { sealSecret } from "../crypto/secret-box";
import type { IntrospectedTableDetail } from "../datasource/adapter";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { assertAdmin, assertPerson, isAdminRole } from "../workspace/workspace-context";
import {
  adapterForConnection,
  adapterForDataSource,
  canOpenSecret,
  closeDataSourcePool,
  dataSourceSecretAad,
  storedPassword,
} from "./adapters";
import { takeConnectionAttempt } from "./connection-attempts";
import type { DataSourceRow } from "./dto";
import { toDataSource } from "./dto";
import { badRequest, conflict, withClientErrors } from "./errors";
import { requireDataSourceRow } from "./metadata";

/**
 * Per data source of the workspace: its objects, and its writes still being recorded (their
 * `record_write_intent` rows, see `bookkeeping-recovery.ts`: few, each booked or dropped by the
 * workspace's next sweep that can reach its database).
 */
const countsOf = async (organizationId: string) => {
  const [objects, pending] = await Promise.all([
    db
      .select({ dataSourceId: crmObject.dataSourceId, total: count() })
      .from(crmObject)
      .where(eq(crmObject.organizationId, organizationId))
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
      .where(eq(recordWriteIntent.organizationId, organizationId))
      .groupBy(crmObject.dataSourceId),
  ]);
  const objectCounts = new Map(objects.map((row) => [row.dataSourceId, row.total]));
  const pendingCounts = new Map(pending.map((row) => [row.dataSourceId, row.total]));
  return (dataSourceId: string) => ({
    objects: objectCounts.get(dataSourceId) ?? 0,
    pendingWrites: pendingCounts.get(dataSourceId) ?? 0,
  });
};

/** Whether the caller may see where data sources connect (owners and admins). */
const seesConnection = (workspace: WorkspaceContext) => ({
  connection: isAdminRole(workspace.role),
});

const dto = async (row: DataSourceRow, workspace: WorkspaceContext): Promise<DataSource> => {
  const counts = await countsOf(row.organizationId);
  return toDataSource(row, counts(row.id), seesConnection(workspace));
};

/** The workspace's data sources; connection fields only for owners and admins. */
export const listDataSources = async (workspace: WorkspaceContext) => {
  assertPerson(workspace);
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

/** One data source; connection fields only for owners and admins. */
export const getDataSource = async (workspace: WorkspaceContext, id: string) => {
  assertPerson(workspace);
  const row = await requireDataSourceRow(db, workspace.organizationId, id);
  return { dataSource: await dto(row, workspace) };
};

const requireConnected = async (workspace: WorkspaceContext, id: string) => {
  const row = await requireDataSourceRow(db, workspace.organizationId, id);
  if (row.kind === "managed") {
    throw badRequest("The workspace database is managed by dataembed and can't be changed.");
  }
  return row;
};

/** Tests unsaved connection details on a throwaway pool (counted against the workspace's cap). */
const testConnection = async (
  organizationId: string,
  connection: Parameters<typeof adapterForConnection>[0],
) => {
  takeConnectionAttempt(organizationId);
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

const assertNameFree = async (organizationId: string, name: string, exceptId?: string) => {
  const existing = await db.query.dataSource.findFirst({
    columns: { id: true },
    where: { name, organizationId },
  });
  if (existing && existing.id !== exceptId) {
    throw conflict(`A data source named "${name}" already exists.`);
  }
};

/** Connects a Postgres database: test, then store with the password sealed. */
export const createDataSource = async (
  workspace: WorkspaceContext,
  input: CreateDataSourceInput,
) => {
  assertPerson(workspace);
  assertAdmin(workspace, "manage data sources");
  await assertNameFree(workspace.organizationId, input.name);
  assertConnects(await testConnection(workspace.organizationId, input));
  const id = randomUUID();
  const [row] = await db
    .insert(dataSource)
    .values({
      accessMode: input.accessMode,
      checkedAt: new Date(),
      database: input.database,
      host: input.host,
      id,
      kind: "postgres",
      name: input.name,
      organizationId: workspace.organizationId,
      port: input.port,
      schemas: input.schemas,
      secret: seal(input.password, workspace.organizationId, id),
      sslMode: input.sslMode,
      status: "ok",
      username: input.username,
    })
    .returning();
  if (!row) {
    throw new Error("Inserting the data source returned no row.");
  }
  return { dataSource: toDataSource(row, { objects: 0, pendingWrites: 0 }, { connection: true }) };
};

/** Connection settings after an update (password: the new one, else the stored one). */
const mergedConnection = (row: DataSourceRow, input: UpdateDataSourceInput, password: string) => ({
  accessMode: input.accessMode ?? row.accessMode,
  database: input.database ?? row.database ?? "",
  host: input.host ?? row.host ?? "",
  password,
  port: input.port ?? row.port ?? 5432,
  schemas: input.schemas ?? row.schemas,
  sslMode: input.sslMode ?? row.sslMode,
  username: input.username ?? row.username ?? "",
});

const CONNECTION_FIELDS = [
  "accessMode",
  "database",
  "host",
  "password",
  "port",
  "sslMode",
  "username",
] as const;

/**
 * Updates a connected source. When connection settings change, the new settings are tested
 * first, the secret version is bumped and the old pool closed.
 */
export const updateDataSource = async (
  workspace: WorkspaceContext,
  input: UpdateDataSourceInput,
) => {
  assertPerson(workspace);
  assertAdmin(workspace, "manage data sources");
  const row = await requireConnected(workspace, input.id);
  if (input.name && input.name !== row.name) {
    await assertNameFree(workspace.organizationId, input.name, row.id);
  }
  const reconnect = CONNECTION_FIELDS.some((field) => input[field] !== undefined);
  let { secret } = row;
  if (reconnect) {
    // A new password is used as given: the stored one is only decrypted when it is kept, so a
    // password that no longer decrypts (the encryption key changed) can be replaced.
    const password = input.password ?? storedPassword(row);
    assertConnects(
      await testConnection(workspace.organizationId, mergedConnection(row, input, password)),
    );
    if (input.password !== undefined) {
      secret = seal(input.password, workspace.organizationId, row.id);
    }
  }
  const [updated] = await db
    .update(dataSource)
    .set({
      accessMode: input.accessMode ?? row.accessMode,
      checkedAt: reconnect ? new Date() : row.checkedAt,
      database: input.database ?? row.database,
      host: input.host ?? row.host,
      lastError: reconnect ? null : row.lastError,
      name: input.name ?? row.name,
      port: input.port ?? row.port,
      schemas: input.schemas ?? row.schemas,
      secret,
      secretVersion: reconnect ? row.secretVersion + 1 : row.secretVersion,
      sslMode: input.sslMode ?? row.sslMode,
      status: reconnect ? "ok" : row.status,
      username: input.username ?? row.username,
    })
    .where(and(eq(dataSource.organizationId, workspace.organizationId), eq(dataSource.id, row.id)))
    .returning();
  if (!updated) {
    throw new Error("Updating the data source returned no row.");
  }
  if (reconnect) {
    // The old settings' pool; the next call opens one under the new secret version.
    closeDataSourcePool(row);
  }
  return { dataSource: await dto(updated, workspace) };
};

/** Disconnects a source: its objects, views and overlay values go; the database is untouched. */
export const deleteDataSource = async (workspace: WorkspaceContext, id: string) => {
  assertPerson(workspace);
  assertAdmin(workspace, "manage data sources");
  const row = await requireConnected(workspace, id);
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
  if (row.kind !== "managed" && row.secret !== null && !canOpenSecret(row)) {
    return {
      kind: "auth",
      message: "The stored password can't be read anymore. Enter it again.",
      ok: false,
    };
  }
  return await adapterForDataSource(row).test();
};

/** Tests a stored source (recording the outcome on it) or unsaved connection details. */
export const testDataSource = async (
  workspace: WorkspaceContext,
  input: TestDataSourceInput,
): Promise<TestConnectionResult> => {
  assertPerson(workspace);
  assertAdmin(workspace, "manage data sources");
  if (!("id" in input)) {
    return await testConnection(workspace.organizationId, input);
  }
  const row = await requireDataSourceRow(db, workspace.organizationId, input.id);
  takeConnectionAttempt(workspace.organizationId);
  const result = await testStored(row);
  await recordCheck(row, result);
  return result;
};

/** The schemas a source exposes (the managed source: its own schema). */
const schemasOf = (row: DataSourceRow) =>
  row.kind === "managed" && row.managedSchema ? [row.managedSchema] : row.schemas;

/** Introspects a source's schemas with full column detail. */
export const introspectDetail = async (row: DataSourceRow) => {
  const tables = await withClientErrors(() => adapterForDataSource(row).introspect(schemasOf(row)));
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
 * The tables a source exposes, each marked with the object it is imported as (if any). Admins
 * only: it lists every table and column of the database, including ones never imported.
 */
export const introspectDataSource = async (workspace: WorkspaceContext, id: string) => {
  assertPerson(workspace);
  assertAdmin(workspace, "manage data sources");
  const row = await requireDataSourceRow(db, workspace.organizationId, id);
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
    tables: tables.map((table) =>
      toIntrospectedTable(table, imported.get(tableKey(table.schema, table.name)) ?? null),
    ),
  };
};
