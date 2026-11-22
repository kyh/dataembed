import {
  connectionOfStored,
  postgresCredentials,
} from "@repo/contract/data-source/postgres-connection";
import type { JsonObject } from "@repo/contract/value/value-schema";

import { scheduleBackground } from "../background";
import { toClientError } from "../errors";
import {
  createSourceHandle,
  enteredHostTrust,
  MAX_CONNECTIONS,
  sourceConnectionOf,
} from "../postgres/open";
import type { SourceConnection } from "../postgres/pool-cache";
import { evictSourcePool } from "../postgres/pool-cache";
import type { DataSourceRow } from "./data-source-dto";
import { credentialsOf } from "./secrets";

const SAMPLE_MAX_CONNECTIONS = 2;

const poolOf = (row: DataSourceRow) =>
  (row.sampleBuiltAt === null
    ? { maxConnections: MAX_CONNECTIONS, trust: enteredHostTrust() }
    : { maxConnections: SAMPLE_MAX_CONNECTIONS, trust: "deployment" }) satisfies Pick<
    SourceConnection,
    "maxConnections" | "trust"
  >;

const cacheKeyOf = (row: DataSourceRow) => `${row.id}:${row.connectionVersion}`;

export const openSource = async (row: DataSourceRow) => {
  let credentials: JsonObject;

  try {
    credentials = await credentialsOf(row);
  } catch (error) {
    throw toClientError(error);
  }

  const { password = "" } = postgresCredentials.partial().parse(credentials);

  return createSourceHandle(
    sourceConnectionOf(connectionOfStored(row.connection), password, {
      ...poolOf(row),
      accessMode: row.accessMode,
      cacheKey: cacheKeyOf(row),
    }),
  );
};

/** The old pool drains after the response, so the caller never waits for its slow statements. */
export const evictSource = (row: DataSourceRow) => {
  const draining = evictSourcePool(cacheKeyOf(row));
  scheduleBackground(() => draining, `release the connection of data source ${row.id}`);
};
