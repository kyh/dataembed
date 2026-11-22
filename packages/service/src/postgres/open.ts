import { randomUUID, X509Certificate } from "node:crypto";

import type {
  AccessMode,
  TestConnectionResult,
} from "@repo/contract/data-source/data-source-schema";
import type {
  ConnectionInput,
  PostgresConnection,
} from "@repo/contract/data-source/postgres-connection";

import type { BridgeRoute } from "../bridge/bridge-session";
import { createBridgedSource, keepPasswordOnBridge } from "../bridge/bridged-source";
import { env } from "../env";
import { connectionKindOf, validationError } from "./errors";
import type { HostTrust } from "./connect";
import type { SourceHandle } from "./handle";
import { runSchemaStatements } from "./ddl";
import { STATEMENT_TIMEOUT_MS } from "./limits";
import { operationsOf } from "./operation";
import type { ExternalConnection } from "./pool-cache";
import { evictExternalPool, getExternalPool, withSideConnection } from "./pool-cache";
import { createPostgresReader } from "./reader";
import { explainSql, runReadOnlySql, runSqlScript } from "./sql-console";
import { postgresDriver } from "./transaction";
import { createPostgresWriter } from "./writer";

/** Connections per pool. Small: serverless instances each hold their own pools. */
export const MAX_CONNECTIONS = 3;

/** The one read of DATA_SOURCE_ALLOW_PRIVATE_HOSTS: how far a host people entered is trusted. */
export const enteredHostTrust = () =>
  (env.DATA_SOURCE_ALLOW_PRIVATE_HOSTS ? "private" : "public") satisfies HostTrust;

/** A connection failure, or any failed `test`, forgets the pool so the next call starts fresh. */
export const createExternalSource = (connection: ExternalConnection) => {
  const operations = operationsOf(
    {
      forget: () => {
        void evictExternalPool(connection.cacheKey);
      },
      driver: async () => postgresDriver(await getExternalPool(connection)),
    },
    {
      accessMode: connection.accessMode,
      statementTimeoutMs: connection.statementTimeoutMs,
    },
  );

  return {
    applySchema: (statements) => runSchemaStatements(operations, statements),
    kind: "direct",
    read: (work) => operations.read(work),
    reader: createPostgresReader(operations),
    session: (work) => withSideConnection(connection, work),
    sql: (text, sqlOptions) =>
      withSideConnection(connection, (side) => runReadOnlySql(side, text, sqlOptions)),
    sqlPlan: (text, planOptions) =>
      withSideConnection(connection, (side) => explainSql(side, text, planOptions)),
    sqlScript: (script, scriptOptions) =>
      withSideConnection(connection, (side) => runSqlScript(side, script, scriptOptions)),
    writer: createPostgresWriter(operations),
  } satisfies SourceHandle;
};

const PEM_BLOCK = /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/gu;

const assertReadableCa = (ca: string | null) => {
  if (ca === null) {
    return;
  }

  const blocks = ca.match(PEM_BLOCK) ?? [];

  try {
    if (blocks.length === 0) {
      throw new Error("No certificate.");
    }

    for (const block of blocks) {
      void new X509Certificate(block);
    }
  } catch (error) {
    throw validationError(
      "The CA certificate can't be read.",
      "ca",
      error instanceof Error ? error : undefined,
    );
  }
};

export const externalConnectionOf = (
  settings: PostgresConnection,
  password: string,
  rest: Pick<ExternalConnection, "accessMode" | "cacheKey" | "maxConnections" | "trust">,
) => ({
  ...settings,
  ...rest,
  password: () => password,
  statementTimeoutMs: STATEMENT_TIMEOUT_MS,
});

const testBridgedDetails = async (
  input: { accessMode: AccessMode; connection: ConnectionInput; schemas: readonly string[] },
  bridge: BridgeRoute,
) => {
  const source = createBridgedSource(bridge, input.connection, input.accessMode);

  if (input.connection.password !== "") {
    try {
      await keepPasswordOnBridge(bridge, source.begin.login, input.connection.password);
    } catch (error) {
      const kind = connectionKindOf(error);

      if (kind === null || !(error instanceof Error)) {
        throw error;
      }

      return { kind, message: error.message, ok: false } satisfies TestConnectionResult;
    }
  }

  return await source.reader.test(input.schemas);
};

/**
 * `bridge`: the route through the bridge the details name, resolved in their workspace. Through
 * it, a password typed goes to its computer, which keeps it, and the test signs in with the one
 * kept there.
 */
export const testConnectionDetails = async (
  input: {
    accessMode: AccessMode;
    connection: ConnectionInput;
    schemas: readonly string[];
  },
  bridge: BridgeRoute | null,
) => {
  assertReadableCa(input.connection.ca);

  if (bridge !== null) {
    return await testBridgedDetails(input, bridge);
  }

  const cacheKey = `unsaved:${randomUUID()}`;

  const source = createExternalSource(
    externalConnectionOf(input.connection, input.connection.password, {
      accessMode: input.accessMode,
      cacheKey,
      maxConnections: 1,
      trust: enteredHostTrust(),
    }),
  );

  try {
    return await source.reader.test(input.schemas);
  } finally {
    await evictExternalPool(cacheKey);
  }
};
