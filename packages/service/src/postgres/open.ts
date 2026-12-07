import { randomUUID, X509Certificate } from "node:crypto";

import type {
  AccessMode,
  TestConnectionResult,
} from "@repo/contract/data-source/data-source-schema";
import type {
  ConnectionInput,
  PostgresConnection,
} from "@repo/contract/data-source/postgres-connection";

import type { BridgeRoute } from "../bridge/bridge-session.ts";
import { createBridgedSource, keepPasswordOnBridge } from "../bridge/bridged-source.ts";
import { env } from "../env.ts";
import type { HostTrust } from "./connect.ts";
import { runSchemaStatements } from "./ddl.ts";
import { connectionKindOf, validationError } from "./errors.ts";
import type { SourceHandle } from "./handle.ts";
import { STATEMENT_TIMEOUT_MS } from "./limits.ts";
import { operationsOf } from "./operation.ts";
import type { SourceConnection } from "./pool-cache.ts";
import { evictSourcePool, getSourcePool, withSideConnection, withSqlTurn } from "./pool-cache.ts";
import { createPostgresReader } from "./reader.ts";
import { sideConsole } from "./side-console.ts";
import { explainSql, runReadOnlySql, runSqlScript } from "./sql-console.ts";
import { postgresDriver } from "./transaction.ts";
import { createPostgresWriter } from "./writer.ts";

/** Connections per pool. Small: serverless instances each hold their own pools. */
export const MAX_CONNECTIONS = 3;

/** The one read of DATA_SOURCE_ALLOW_PRIVATE_HOSTS: how far a host people entered is trusted. */
export const enteredHostTrust = () =>
  (env.DATA_SOURCE_ALLOW_PRIVATE_HOSTS ? "private" : "public") satisfies HostTrust;

const turnOf = (options: { signal?: AbortSignal; timeoutMs: number }) =>
  options.signal === undefined
    ? { waitMs: options.timeoutMs }
    : { signal: options.signal, waitMs: options.timeoutMs };

/** A connection failure, or any failed `test`, forgets the pool so the next call starts fresh. */
export const createSourceHandle = (connection: SourceConnection) => {
  const operations = operationsOf(
    {
      forget: () => {
        void evictSourcePool(connection.cacheKey);
      },
      driver: async () => postgresDriver(await getSourcePool(connection)),
    },
    {
      accessMode: connection.accessMode,
      statementTimeoutMs: connection.statementTimeoutMs,
    },
  );

  return {
    applySchema: async (statements) => {
      await runSchemaStatements(operations, statements);
    },
    kind: "direct",
    read: async (work) => await operations.read(work),
    reader: createPostgresReader(operations),
    session: async (work) => await withSideConnection(connection, work),
    sql: async (text, sqlOptions) =>
      await withSqlTurn(
        connection,
        turnOf(sqlOptions),
        async (side) => await runReadOnlySql(sideConsole(side), text, sqlOptions),
      ),
    sqlPlan: async (text, planOptions) =>
      await withSqlTurn(
        connection,
        turnOf(planOptions),
        async (side) => await explainSql(sideConsole(side), text, planOptions),
      ),
    sqlScript: async (script, scriptOptions) =>
      await withSqlTurn(
        connection,
        turnOf(scriptOptions),
        async (side) => await runSqlScript(sideConsole(side), script, scriptOptions),
      ),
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

export const sourceConnectionOf = (
  settings: PostgresConnection,
  password: string,
  rest: Pick<SourceConnection, "accessMode" | "cacheKey" | "maxConnections" | "trust">,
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

  const source = createSourceHandle(
    sourceConnectionOf(input.connection, input.connection.password, {
      accessMode: input.accessMode,
      cacheKey,
      maxConnections: 1,
      trust: enteredHostTrust(),
    }),
  );

  try {
    return await source.reader.test(input.schemas);
  } finally {
    await evictSourcePool(cacheKey);
  }
};
