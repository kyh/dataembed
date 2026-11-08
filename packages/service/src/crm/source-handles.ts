/**
 * A stored data source's handle, opened from its row: its stored settings
 * (`data_source.connection`) and credentials (`data_source.secrets`, a sealed JSON map opened per
 * call: cheap, and a key problem surfaces as a clear error). The record service opens sources
 * through `openSource` (`sources.ts`), which also resyncs a source whose tables changed; a sync
 * opens them here, so the two don't import each other.
 */
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import {
  connectionOfStored,
  postgresCredentials,
} from "@repo/contract/data-source/postgres-connection";

import { openSecret, SecretBoxError } from "../crypto/secret-box";
import type { SourceHandle } from "../datasource/handle";
import type { StoredSource } from "../datasource/postgres/open";
import { openStoredSource } from "../datasource/postgres/open";
import type { DataSourceRow } from "./dto";
import { toClientError } from "./errors";

/** Connections the sample's pool may hold: the sample server serves every workspace's. */
const SAMPLE_MAX_CONNECTIONS = 2;

/** Additional authenticated data binding a stored secret to its row and workspace. */
export const dataSourceSecretAad = (organizationId: string, dataSourceId: string) =>
  `${organizationId}:data_source:${dataSourceId}`;

/** The pool-cache key of a stored source's current settings and credentials. */
export const cacheKeyOf = (row: DataSourceRow) => `${row.id}:${row.secretVersion}`;

/** A source's opened credentials (`{}` when none); throws `SecretBoxError` when they don't open. */
const credentialsOf = (row: DataSourceRow): JsonObject =>
  row.secrets === null
    ? {}
    : jsonObjectSchema.parse(
        JSON.parse(openSecret(row.secrets, dataSourceSecretAad(row.organizationId, row.id))),
      );

/**
 * Opens a stored source; cheap per call. Credentials that no longer open (the encryption key
 * changed) are PRECONDITION_FAILED, asking for them again. The sample's server is the
 * deployment's own (`trusted`), and serves every workspace's sample, so its pool is smaller.
 */
export const openSourceHandle = (
  row: DataSourceRow,
  onSchemaMismatch?: () => void,
): SourceHandle => {
  let credentials: JsonObject;
  try {
    credentials = credentialsOf(row);
  } catch (error) {
    throw toClientError(error);
  }
  const { password = "" } = postgresCredentials.partial().parse(credentials);
  const stored: StoredSource = {
    accessMode: row.accessMode,
    cacheKey: cacheKeyOf(row),
    connection: connectionOfStored(row.connection),
    onSchemaMismatch,
    password,
  };
  if (row.sampleResetAt !== null) {
    stored.maxConnections = SAMPLE_MAX_CONNECTIONS;
    stored.pool = { trusted: true };
  }
  return openStoredSource(stored);
};

/** Whether a source's stored credentials still open (false after the encryption key changed). */
export const canOpenSecrets = (row: DataSourceRow) => {
  try {
    credentialsOf(row);
    return true;
  } catch (error) {
    if (error instanceof SecretBoxError) {
      return false;
    }
    throw error;
  }
};
