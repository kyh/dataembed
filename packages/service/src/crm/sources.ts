// A source's stored row to something open: its credentials unsealed, its pool, its handle.
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import {
  connectionOfStored,
  postgresCredentials,
} from "@repo/contract/data-source/postgres-connection";
import { ORPCError } from "@orpc/server";

import { scheduleBackground } from "../background";
import { openSecret, sealSecret, SecretBoxError } from "../crypto/secret-box";
import type { SourceHandle } from "../datasource/handle";
import {
  createExternalSource,
  enteredHostTrust,
  externalConnectionOf,
  MAX_CONNECTIONS,
} from "../datasource/open";
import type { ExternalConnection } from "../datasource/pool-cache";
import { evictExternalPool } from "../datasource/pool-cache";
import type { DataSourceRow } from "./dto";
import { toClientError } from "./errors";

/** Connections the sample's pool may hold: the sample server serves every workspace's. */
const SAMPLE_MAX_CONNECTIONS = 2;

/** The sample's host is the deployment's own, which its operator set; any other, people entered. */
const poolOf = (row: DataSourceRow): Pick<ExternalConnection, "maxConnections" | "trust"> =>
  row.sampleBuiltAt === null
    ? { maxConnections: MAX_CONNECTIONS, trust: enteredHostTrust() }
    : { maxConnections: SAMPLE_MAX_CONNECTIONS, trust: "deployment" };

export const dataSourceSecretAad = (organizationId: string, dataSourceId: string) =>
  `${organizationId}:data_source:${dataSourceId}`;

const cacheKeyOf = (row: DataSourceRow) => `${row.id}:${row.secretVersion}`;

const credentialsOf = async (row: DataSourceRow): Promise<JsonObject> =>
  row.secrets === null
    ? {}
    : jsonObjectSchema.parse(
        JSON.parse(await openSecret(row.secrets, dataSourceSecretAad(row.organizationId, row.id))),
      );

export const openSource = async (row: DataSourceRow): Promise<SourceHandle> => {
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

export const sealSecrets = async (credentials: JsonObject, organizationId: string, id: string) => {
  const kept = Object.entries(credentials).filter(([, value]) => value !== "" && value !== null);
  if (kept.length === 0) {
    return null;
  }
  try {
    return await sealSecret(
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

/** The old pool drains after the response, so the caller never waits for its slow statements. */
export const evictSource = (row: DataSourceRow) => {
  const draining = evictExternalPool(cacheKeyOf(row));
  scheduleBackground(() => draining, `release the connection of data source ${row.id}`);
};
