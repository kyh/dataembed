import type { JsonObject } from "@repo/contract/value/value-schema";
import { jsonObjectSchema } from "@repo/contract/value/value-schema";
import {
  connectionOfStored,
  postgresCredentials,
} from "@repo/contract/data-source/postgres-connection";
import { ORPCError } from "@orpc/server";

import { scheduleBackground } from "../background";
import { openSecret, sealSecret, SecretBoxError } from "../crypto/secret-box";
import {
  createExternalSource,
  enteredHostTrust,
  externalConnectionOf,
  MAX_CONNECTIONS,
} from "../postgres/open";
import type { ExternalConnection } from "../postgres/pool-cache";
import { evictExternalPool } from "../postgres/pool-cache";
import type { DataSourceRow } from "./data-source-dto";
import { toClientError } from "../errors";

const SAMPLE_MAX_CONNECTIONS = 2;

const poolOf = (row: DataSourceRow) =>
  (row.sampleBuiltAt === null
    ? { maxConnections: MAX_CONNECTIONS, trust: enteredHostTrust() }
    : { maxConnections: SAMPLE_MAX_CONNECTIONS, trust: "deployment" }) satisfies Pick<
    ExternalConnection,
    "maxConnections" | "trust"
  >;

// WARNING: the label is sealed into stored ciphertext, not a table name: changing it leaves every sealed secret unreadable.
export const dataSourceSecretAad = (workspaceId: string, dataSourceId: string) =>
  `${workspaceId}:data_source:${dataSourceId}`;

const cacheKeyOf = (row: DataSourceRow) => `${row.id}:${row.connectionVersion}`;

const credentialsOf = async (row: DataSourceRow) =>
  row.secrets === null
    ? {}
    : jsonObjectSchema.parse(
        JSON.parse(await openSecret(row.secrets, dataSourceSecretAad(row.workspaceId, row.id))),
      );

export const openSource = async (row: DataSourceRow) => {
  let credentials: JsonObject;

  try {
    credentials = await credentialsOf(row);
  } catch (error) {
    throw toClientError(error);
  }

  const { password = "" } = postgresCredentials.partial().parse(credentials);

  return createExternalSource(
    externalConnectionOf(connectionOfStored(row.connection), password, {
      ...poolOf(row),
      accessMode: row.accessMode,
      cacheKey: cacheKeyOf(row),
    }),
  );
};

export const canOpenSecrets = async (row: DataSourceRow) => {
  try {
    await credentialsOf(row);

    return true;
  } catch (error) {
    if (error instanceof SecretBoxError) {
      return false;
    }

    throw error;
  }
};

export const sealSecrets = async (credentials: JsonObject, workspaceId: string, id: string) => {
  const kept = Object.entries(credentials).filter(([, value]) => value !== "" && value !== null);

  if (kept.length === 0) {
    return null;
  }

  try {
    return await sealSecret(
      JSON.stringify(Object.fromEntries(kept)),
      dataSourceSecretAad(workspaceId, id),
    );
  } catch (error) {
    throw new ORPCError("PRECONDITION_FAILED", {
      cause: error,
      message:
        "This server has no encryption key (DATA_ENCRYPTION_KEY or BETTER_AUTH_SECRET), so it can't store passwords.",
    });
  }
};

/** The old pool drains after the response, so the caller never waits for its slow statements. */
export const evictSource = (row: DataSourceRow) => {
  const draining = evictExternalPool(cacheKeyOf(row));
  scheduleBackground(() => draining, `release the connection of data source ${row.id}`);
};
