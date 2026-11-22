import type { RemoteLogin } from "@repo/contract/bridge/bridge-protocol";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import {
  connectionOfStored,
  postgresCredentials,
} from "@repo/contract/data-source/postgres-connection";
import { ORPCError } from "@orpc/server";

import { scheduleBackground } from "../background";
import { createBridgedSource } from "../bridge/bridged-source";
import { bridgeFor, bridgeRoute } from "../bridge/bridges";
import { openSecret, sealSecret, SecretBoxError } from "../crypto/secret-box";
import {
  createExternalSource,
  enteredHostTrust,
  externalConnectionOf,
  MAX_CONNECTIONS,
} from "../postgres/open";
import type { ExternalConnection } from "../postgres/pool-cache";
import { evictExternalPool } from "../postgres/pool-cache";
import type { DataSourceRow } from "../crm/dto";
import { toClientError } from "../crm/errors";

const SAMPLE_MAX_CONNECTIONS = 2;

const poolOf = (row: DataSourceRow) =>
  (row.sampleBuiltAt === null
    ? { maxConnections: MAX_CONNECTIONS, trust: enteredHostTrust() }
    : { maxConnections: SAMPLE_MAX_CONNECTIONS, trust: "deployment" }) satisfies Pick<
    ExternalConnection,
    "maxConnections" | "trust"
  >;

export const dataSourceSecretAad = (organizationId: string, dataSourceId: string) =>
  `${organizationId}:data_source:${dataSourceId}`;

const cacheKeyOf = (row: DataSourceRow) => `${row.id}:${row.secretVersion}`;

const credentialsOf = async (row: DataSourceRow) =>
  row.secrets === null
    ? {}
    : jsonObjectSchema.parse(
        JSON.parse(await openSecret(row.secrets, dataSourceSecretAad(row.organizationId, row.id))),
      );

/** A local source signs in on its bridge's computer, so the server holds no password for it. */
export const openSource = async (row: DataSourceRow) => {
  const settings = connectionOfStored(row.connection);

  if (row.bridgeId !== null) {
    const bridge = bridgeRoute(await bridgeFor(row.organizationId, row.bridgeId), {
      host: settings.host,
      id: row.id,
      name: row.name,
      port: settings.port,
    });

    return createBridgedSource(bridge, settings, row.accessMode);
  }

  let credentials: JsonObject;

  try {
    credentials = await credentialsOf(row);
  } catch (error) {
    throw toClientError(error);
  }

  const { password = "" } = postgresCredentials.partial().parse(credentials);

  return createExternalSource(
    externalConnectionOf(settings, password, {
      ...poolOf(row),
      accessMode: row.accessMode,
      cacheKey: cacheKeyOf(row),
    }),
  );
};

/** A cloud source's whole login, for the bridge that copies to or from it, and nothing else. */
export const remoteLoginOf = async (row: DataSourceRow) => {
  const settings = connectionOfStored(row.connection);
  const { password = "" } = postgresCredentials.partial().parse(await credentialsOf(row));

  return {
    ca: settings.ca,
    database: settings.database,
    host: settings.host,
    password,
    port: settings.port,
    sslMode: settings.sslMode,
    user: settings.username,
  } satisfies RemoteLogin;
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
