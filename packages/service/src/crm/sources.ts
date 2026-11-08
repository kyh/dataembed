/**
 * Stored data sources, opened: the record service's one way to a source's records. A source is
 * opened from its stored settings (`data_source.connection`) and credentials
 * (`data_source.secrets`, a sealed JSON map opened per call: cheap, and a key problem surfaces as a
 * clear error).
 */
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import type { TestConnectionInput } from "@repo/contract/data-source/data-source-schema";
import {
  connectionOfStored,
  postgresCredentials,
} from "@repo/contract/data-source/postgres-connection";
import { ORPCError } from "@orpc/server";

import { scheduleBackground } from "../background";
import { openSecret, SecretBoxError, sealSecret } from "../crypto/secret-box";
import type { SourceHandle } from "../datasource/handle";
import type { StoredSource } from "../datasource/postgres/open";
import { openStoredSource, testConnectionDetails } from "../datasource/postgres/open";
import { evictExternalPool } from "../datasource/postgres/pool-cache";
import type { DataSourceRow } from "./dto";
import { toClientError } from "./errors";

/** Connections the sample's pool may hold: the sample server serves every workspace's. */
const SAMPLE_MAX_CONNECTIONS = 2;

/** Additional authenticated data binding a stored secret to its row and workspace. */
export const dataSourceSecretAad = (organizationId: string, dataSourceId: string) =>
  `${organizationId}:data_source:${dataSourceId}`;

/** The pool-cache key of a stored source's current settings and credentials. */
const cacheKeyOf = (row: DataSourceRow) => `${row.id}:${row.secretVersion}`;

/** A source's opened credentials (`{}` when none); throws `SecretBoxError` when they don't open. */
const credentialsOf = (row: DataSourceRow): JsonObject =>
  row.secrets === null
    ? {}
    : jsonObjectSchema.parse(
        JSON.parse(openSecret(row.secrets, dataSourceSecretAad(row.organizationId, row.id))),
      );

/**
 * Opens a stored source for record work; cheap per call. Credentials that no longer open (the
 * encryption key changed) are PRECONDITION_FAILED, asking for them again. The sample's server is
 * the deployment's own (`trusted`), and serves every workspace's sample, so its pool is smaller.
 */
export const openSource = (row: DataSourceRow): SourceHandle => {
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

/**
 * Seals a source's credentials for `data_source.secrets`, bound to its row; null when there are
 * none to keep (every value blank). PRECONDITION_FAILED when the server has no encryption key.
 */
export const sealSecrets = (credentials: JsonObject, organizationId: string, id: string) => {
  const kept = Object.entries(credentials).filter(([, value]) => value !== "" && value !== null);
  if (kept.length === 0) {
    return null;
  }
  try {
    return sealSecret(
      JSON.stringify(Object.fromEntries(kept)),
      dataSourceSecretAad(organizationId, id),
    );
  } catch (error) {
    throw new ORPCError("PRECONDITION_FAILED", {
      cause: error,
      message:
        "This server has no encryption key (DATA_ENCRYPTION_KEY or BETTER_AUTH_SECRET), so it can't store passwords.",
    });
  }
};

/**
 * Tests connection details before they're saved, on a one-off pool, with the access and schemas
 * they would have; nothing is stored. The procedures that reach here count it against the
 * person's connection limit (`RATE_LIMITS.connection`).
 */
export const testConnection = (input: TestConnectionInput) => testConnectionDetails(input);

/**
 * Forgets what a source's current settings opened (a pool), without reading its credentials:
 * call it after they changed, or the source was deleted. The old pool drains after the response
 * (its transactions run to their own end), so the caller never waits for a slow statement of it.
 */
export const evictSource = (row: DataSourceRow) => {
  const draining = evictExternalPool(cacheKeyOf(row));
  scheduleBackground(() => draining, `release the connection of data source ${row.id}`);
};
