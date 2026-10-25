/**
 * Which adapter serves a data source: the managed source runs on our own database; a connected
 * Postgres gets an external adapter whose pool is shared by `<id>:<secretVersion>` and whose
 * password is decrypted per call (cheap) so a key problem surfaces as a clear error.
 */
import { randomUUID } from "node:crypto";

import type { ConnectionInput } from "@repo/contract/data-source/data-source-schema";

import { openSecret } from "../crypto/secret-box";
import type { DataSourceAdapter, ExternalConnection } from "../datasource/adapter";
import { createExternalAdapter, createManagedAdapter } from "../datasource/postgres/adapter";
import type { DataSourceRow } from "./dto";
import { badRequest, toClientError } from "./errors";

/** Connections per external pool. Small: serverless instances each hold their own pools. */
const EXTERNAL_MAX_CONNECTIONS = 3;
/** Statement timeout for queries against customer databases. */
const EXTERNAL_STATEMENT_TIMEOUT_MS = 15_000;

/** Additional authenticated data binding a stored password to its row and workspace. */
export const dataSourceSecretAad = (organizationId: string, dataSourceId: string) =>
  `${organizationId}:data_source:${dataSourceId}`;

const requireField = <T>(value: T | null, label: string): T => {
  if (value === null) {
    throw badRequest(`This data source has no ${label}. Edit its connection settings.`);
  }
  return value;
};

/** Decrypts a source's stored password (`""` when none); PRECONDITION_FAILED when it can't. */
export const storedPassword = (row: DataSourceRow) => {
  if (row.secret === null) {
    return "";
  }
  try {
    return openSecret(row.secret, dataSourceSecretAad(row.organizationId, row.id));
  } catch (error) {
    throw toClientError(error);
  }
};

/** The adapter for a stored data source. Cheap to create per call. */
export const adapterForDataSource = (row: DataSourceRow): DataSourceAdapter => {
  if (row.kind === "managed") {
    return createManagedAdapter();
  }
  const password = storedPassword(row);
  return createExternalAdapter({
    accessMode: row.accessMode,
    cacheKey: `${row.id}:${row.secretVersion}`,
    database: requireField(row.database, "database"),
    host: requireField(row.host, "host"),
    maxConnections: EXTERNAL_MAX_CONNECTIONS,
    password: () => password,
    port: requireField(row.port, "port"),
    sslMode: row.sslMode,
    statementTimeoutMs: EXTERNAL_STATEMENT_TIMEOUT_MS,
    username: requireField(row.username, "user"),
  });
};

/**
 * An adapter for unsaved connection details (testing before saving). Its pool has a one-off
 * cache key: call `close()` when done so it is not kept around.
 */
export const adapterForConnection = (connection: ConnectionInput): DataSourceAdapter => {
  const external: ExternalConnection = {
    accessMode: connection.accessMode,
    cacheKey: `unsaved:${randomUUID()}`,
    database: connection.database,
    host: connection.host,
    maxConnections: 1,
    password: () => connection.password,
    port: connection.port,
    sslMode: connection.sslMode,
    statementTimeoutMs: EXTERNAL_STATEMENT_TIMEOUT_MS,
    username: connection.username,
  };
  return createExternalAdapter(external);
};
