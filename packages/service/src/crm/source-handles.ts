// A sync opens sources here rather than through `openSource` (`sources.ts`), so the two don't
// import each other.
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import {
  connectionOfStored,
  postgresCredentials,
} from "@repo/contract/data-source/postgres-connection";

import { openSecret, SecretBoxError } from "../crypto/secret-box";
import type { SourceHandle } from "../datasource/handle";
import type { StoredSource } from "../datasource/open";
import { enteredHostTrust, MAX_CONNECTIONS, openStoredSource } from "../datasource/open";
import type { DataSourceRow } from "./dto";
import { toClientError } from "./errors";

/** Connections the sample's pool may hold: the sample server serves every workspace's. */
const SAMPLE_MAX_CONNECTIONS = 2;

/** The only place a host is trusted as the deployment's own: the sample's, which its operator set. */
const poolOf = (row: DataSourceRow): Pick<StoredSource, "maxConnections" | "trust"> =>
  row.sampleBuiltAt === null
    ? { maxConnections: MAX_CONNECTIONS, trust: enteredHostTrust() }
    : { maxConnections: SAMPLE_MAX_CONNECTIONS, trust: "deployment" };

export const dataSourceSecretAad = (organizationId: string, dataSourceId: string) =>
  `${organizationId}:data_source:${dataSourceId}`;

export const cacheKeyOf = (row: DataSourceRow) => `${row.id}:${row.secretVersion}`;

const credentialsOf = (row: DataSourceRow): JsonObject =>
  row.secrets === null
    ? {}
    : jsonObjectSchema.parse(
        JSON.parse(openSecret(row.secrets, dataSourceSecretAad(row.organizationId, row.id))),
      );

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
  return openStoredSource({
    ...poolOf(row),
    accessMode: row.accessMode,
    cacheKey: cacheKeyOf(row),
    connection: connectionOfStored(row.connection),
    onSchemaMismatch,
    password,
  });
};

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
