import { ORPCError } from "@orpc/server";
import type { RemoteLogin } from "@repo/contract/bridge/bridge-protocol";
import {
  connectionOfStored,
  postgresCredentials,
} from "@repo/contract/data-source/postgres-connection";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { jsonObjectSchema } from "@repo/contract/value/value-schema";

import { openSecret, sealSecret, SecretBoxError } from "../crypto/secret-box.ts";
import type { DataSourceRow } from "./data-source-dto.ts";

// WARNING: the label is sealed into stored ciphertext, not a table name: changing it leaves every sealed secret unreadable.
export const dataSourceSecretAad = (workspaceId: string, dataSourceId: string) =>
  `${workspaceId}:data_source:${dataSourceId}`;

export const credentialsOf = async (row: DataSourceRow) =>
  row.secrets === null
    ? {}
    : jsonObjectSchema.parse(
        JSON.parse(await openSecret(row.secrets, dataSourceSecretAad(row.workspaceId, row.id))),
      );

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
