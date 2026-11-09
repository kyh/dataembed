// Cheap to open per call: pools are shared by `<dataSourceId>:<secretVersion>`, so changed
// credentials never reuse one.
import { randomUUID, X509Certificate } from "node:crypto";

import type {
  AccessMode,
  TestConnectionResult,
} from "@repo/contract/data-source/data-source-schema";
import type {
  ConnectionInput,
  PostgresConnection,
} from "@repo/contract/data-source/postgres-connection";

import { validationError } from "./errors";
import type { SourceHandle } from "./handle";
import { runSchemaStatements } from "./ddl";
import { operationsOf } from "./operation";
import type { ExternalConnection, ExternalPoolOptions } from "./pool-cache";
import { evictExternalPool, getExternalPool, withSideConnection } from "./pool-cache";
import { createPostgresReader } from "./reader";
import { assertSingleReadStatement, runReadOnlySql } from "./sql-console";
import { createPostgresWriter } from "./writer";

/** Connections per pool. Small: serverless instances each hold their own pools. */
export const MAX_CONNECTIONS = 3;
export const STATEMENT_TIMEOUT_MS = 15_000;

/** A connection failure, or any failed `test`, forgets the pool so the next call starts fresh. */
export const createExternalSource = (
  connection: ExternalConnection,
  options: ExternalPoolOptions = {},
  onSchemaMismatch?: () => void,
): SourceHandle => {
  const operations = operationsOf(
    {
      forget: () => {
        void evictExternalPool(connection.cacheKey);
      },
      pool: () => getExternalPool(connection, options),
    },
    {
      accessMode: connection.accessMode,
      onSchemaMismatch,
      statementTimeoutMs: connection.statementTimeoutMs,
    },
  );
  return {
    applySchema: (statements) => runSchemaStatements(operations, statements),
    reader: createPostgresReader(operations),
    sql: async (text, sqlOptions) => {
      assertSingleReadStatement(text);
      return await withSideConnection({ connection, kind: "external", options }, (side) =>
        runReadOnlySql(side, text, sqlOptions),
      );
    },
    writer: createPostgresWriter(operations),
  };
};

const PEM_BLOCK = /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/gu;

/** A certificate that doesn't parse would fail every TLS handshake with a less helpful error. */
export const assertReadableCa = (ca: string | null) => {
  if (ca === null) {
    return;
  }
  const blocks = ca.match(PEM_BLOCK) ?? [];
  try {
    if (blocks.length === 0) {
      throw new Error("No certificate.");
    }
    for (const block of blocks) {
      // The constructor parses the certificate; nothing else is needed of it here.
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

const externalConnectionOf = (
  settings: PostgresConnection,
  password: string,
  rest: Pick<ExternalConnection, "accessMode" | "cacheKey" | "maxConnections">,
): ExternalConnection => ({
  ...rest,
  ca: settings.ca,
  database: settings.database,
  host: settings.host,
  password: () => password,
  port: settings.port,
  sslMode: settings.sslMode,
  statementTimeoutMs: STATEMENT_TIMEOUT_MS,
  username: settings.username,
});

export interface StoredSource {
  accessMode: AccessMode;
  cacheKey: string;
  connection: PostgresConnection;
  maxConnections?: number;
  onSchemaMismatch?: () => void;
  /** How its host is checked (the sample's, which the operator configured, may be private). */
  pool?: ExternalPoolOptions;
  password: string;
}

export const openStoredSource = (source: StoredSource): SourceHandle =>
  createExternalSource(
    externalConnectionOf(source.connection, source.password, {
      accessMode: source.accessMode,
      cacheKey: source.cacheKey,
      maxConnections: source.maxConnections ?? MAX_CONNECTIONS,
    }),
    source.pool,
    source.onSchemaMismatch,
  );

export const testConnectionDetails = async (input: {
  accessMode: AccessMode;
  connection: ConnectionInput;
  schemas: readonly string[];
}): Promise<TestConnectionResult> => {
  assertReadableCa(input.connection.ca);
  const cacheKey = `unsaved:${randomUUID()}`;
  const source = createExternalSource(
    externalConnectionOf(input.connection, input.connection.password, {
      accessMode: input.accessMode,
      cacheKey,
      maxConnections: 1,
    }),
  );
  try {
    return await source.reader.test(input.schemas);
  } finally {
    await evictExternalPool(cacheKey);
  }
};
