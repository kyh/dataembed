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
import {
  createExternalSource,
  enteredHostTrust,
  externalConnectionOf,
  MAX_CONNECTIONS,
} from "../datasource/open";
import type { ExternalConnection } from "../datasource/pool-cache";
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

export const cacheKeyOf = (row: DataSourceRow) => `${row.id}:${row.secretVersion}`;

const credentialsOf = async (row: DataSourceRow): Promise<JsonObject> =>
  row.secrets === null
    ? {}
    : jsonObjectSchema.parse(
        JSON.parse(await openSecret(row.secrets, dataSourceSecretAad(row.organizationId, row.id))),
      );

export const openSourceHandle = async (
  row: DataSourceRow,
  onSchemaMismatch?: () => void,
): Promise<SourceHandle> => {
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
    onSchemaMismatch,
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
