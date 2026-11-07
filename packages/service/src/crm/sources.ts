/**
 * Stored data sources, opened: the record service's one way to a source's records. A source is
 * opened by its kind's server (`datasource/kinds`) from its stored settings
 * (`data_source.connection`) and credentials (`data_source.secrets`, a sealed JSON map opened per
 * call: cheap, and a key problem surfaces as a clear error). Nothing here names a kind.
 */
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import type { TestConnectionInput } from "@repo/contract/data-source/data-source-schema";
import type { ConnectableKindId } from "@repo/contract/data-source/kinds";
import { isConnectableKind } from "@repo/contract/data-source/kinds";
import { ORPCError } from "@orpc/server";

import { openSecret, SecretBoxError, sealSecret } from "../crypto/secret-box";
import type { SourceHandle } from "../datasource/handle";
import { kindServerOf } from "../datasource/kinds";
import type { SourceTypeMap } from "../datasource/source";
import { scheduleBackground } from "../runs/background";
import type { DataSourceRow } from "./dto";
import { toClientError } from "./errors";

/** A source of a kind people connect. */
export type ConnectableSourceRow = DataSourceRow & { kind: ConnectableKindId };

export const isConnectableSource = (row: DataSourceRow): row is ConnectableSourceRow =>
  isConnectableKind(row.kind);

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
 * encryption key changed) are PRECONDITION_FAILED, asking for them again.
 */
export const openSource = (row: DataSourceRow): SourceHandle => {
  let credentials: JsonObject;
  try {
    credentials = credentialsOf(row);
  } catch (error) {
    throw toClientError(error);
  }
  return kindServerOf(row.kind).open({
    accessMode: row.accessMode,
    cacheKey: cacheKeyOf(row),
    connection: row.connection,
    credentials,
    organizationId: row.organizationId,
  });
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
 * Tests connection details before they're saved, on a one-off instance of their kind; nothing is
 * stored. The procedures that reach here count it against the person's connection limit
 * (`RATE_LIMITS.connection`).
 */
export const testConnection = (input: TestConnectionInput) =>
  kindServerOf(input.connection.kind).testConnection(input);

/**
 * Forgets what a connected source's current settings opened (a pool), without reading its
 * credentials: call it after they changed, or the source was deleted. The old pool drains after
 * the response (its transactions run to their own end), so the caller never waits for a slow
 * statement of it.
 */
export const evictSource = (row: ConnectableSourceRow) => {
  const draining = kindServerOf(row.kind).evict(cacheKeyOf(row));
  scheduleBackground(() => draining, `release the connection of data source ${row.id}`);
};

/**
 * Its workspace is gone: releases what the source holds outside our metadata. A connected source
 * is evicted (`evictSource`: its pool drains in the background); what a hosted one holds is gone
 * when this settles.
 */
export const releaseSource = async (row: DataSourceRow) => {
  const { connection, kind } = row;
  if (isConnectableKind(kind)) {
    evictSource({ ...row, kind });
    return;
  }
  await kindServerOf(kind).release({ connection });
};

/** How a source's kind maps its column types (to attribute types and bindings). */
export const typeMapOf = (row: Pick<DataSourceRow, "kind">): SourceTypeMap =>
  kindServerOf(row.kind).typeMap;
