import {
  connectionOfStored,
  postgresCredentials,
} from "@repo/contract/data-source/postgres-connection";
import type { JsonObject } from "@repo/contract/value/value-schema";

import { scheduleBackground } from "../background.ts";
import { createBridgedSource } from "../bridge/bridged-source.ts";
import { bridgeFor, bridgeRoute } from "../bridge/bridges.ts";
import { demoConnectionOf } from "../demo/demo-database.ts";
import { toClientError } from "../errors.ts";
import {
  createSourceHandle,
  enteredHostTrust,
  MAX_CONNECTIONS,
  sourceConnectionOf,
} from "../postgres/open.ts";
import type { SourceConnection } from "../postgres/pool-cache.ts";
import { evictSourcePool } from "../postgres/pool-cache.ts";
import type { DataSourceRow } from "./data-source-dto.ts";
import { credentialsOf } from "./secrets.ts";

const DEMO_MAX_CONNECTIONS = 2;

const poolOf = (row: DataSourceRow) =>
  (row.demoBuiltAt === null
    ? { maxConnections: MAX_CONNECTIONS, trust: enteredHostTrust() }
    : { maxConnections: DEMO_MAX_CONNECTIONS, trust: "deployment" }) satisfies Pick<
    SourceConnection,
    "maxConnections" | "trust"
  >;

const cacheKeyOf = (row: DataSourceRow) => `${row.id}:${row.connectionVersion}`;

/** A local source signs in on its bridge's computer, so the server holds no password for it. */
export const openSource = async (row: DataSourceRow) => {
  const stored = connectionOfStored(row.connection);

  if (row.bridgeId !== null) {
    const bridge = bridgeRoute(await bridgeFor(row.workspaceId, row.bridgeId), {
      host: stored.host,
      id: row.id,
      name: row.name,
      port: stored.port,
    });

    return createBridgedSource(bridge, stored, row.accessMode);
  }

  let credentials: JsonObject;

  try {
    credentials = await credentialsOf(row);
  } catch (error) {
    throw toClientError(error);
  }

  const { password = "" } = postgresCredentials.partial().parse(credentials);
  const [demoRole] = row.schemas;

  const settings =
    row.demoBuiltAt === null || demoRole === undefined ? stored : demoConnectionOf(demoRole);

  return createSourceHandle(
    sourceConnectionOf(settings, password, {
      ...poolOf(row),
      accessMode: row.accessMode,
      cacheKey: cacheKeyOf(row),
    }),
  );
};

/** The old pool drains after the response, so the caller never waits for its slow statements. */
export const evictSource = (row: DataSourceRow) => {
  const draining = evictSourcePool(cacheKeyOf(row));
  scheduleBackground(async () => {
    await draining;
  }, `release the connection of data source ${row.id}`);
};
