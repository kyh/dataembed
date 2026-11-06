/**
 * A connected Postgres (`postgres`): a customer database, opened through the pool cache (its host
 * resolved, SSRF-checked and pinned), whose tables are imported and never altered. Its password is
 * decrypted per call by the record service and handed over here; a pool is shared by
 * `<dataSourceId>:<secretVersion>`, so changed credentials never reuse one.
 */
import { randomUUID, X509Certificate } from "node:crypto";

import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { ConnectionInput } from "@repo/contract/data-source/kinds";
import { postgresConnection, postgresCredentials } from "@repo/contract/data-source/kinds/postgres";

import { validationError } from "../errors";
import { createExternalSource } from "../postgres/open";
import type { ExternalConnection } from "../postgres/pool-cache";
import { evictExternalPool } from "../postgres/pool-cache";
import { postgresTypeMap } from "../postgres/type-map";
import type { ConnectableKindMembers, DataSourceKindServer } from "./kind-server";

/** Connections per pool. Small: serverless instances each hold their own pools. */
const MAX_CONNECTIONS = 3;
/** Statement timeout for queries against customer databases. */
const STATEMENT_TIMEOUT_MS = 15_000;

const PEM_BLOCK = /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/gu;

/**
 * Checks that every certificate of a CA (one PEM block or a chain) parses, before any connection
 * is made with it: one that doesn't would fail every TLS handshake with a less helpful error.
 */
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

/** A source's settings and password as the pool cache takes them. */
const externalConnectionOf = (
  settings: Omit<ConnectionInput, "kind" | "password">,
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

const settingsOf = (connection: JsonObject) =>
  postgresConnection.omit({ kind: true }).parse(connection);

export const postgresKindServer: DataSourceKindServer<false> & ConnectableKindMembers = {
  ddl: null,
  evict: (cacheKey) => evictExternalPool(cacheKey),
  open: ({ accessMode, cacheKey, connection, credentials }) => {
    const { password = "" } = postgresCredentials.partial().parse(credentials);
    return createExternalSource(
      externalConnectionOf(settingsOf(connection), password, {
        accessMode,
        cacheKey,
        maxConnections: MAX_CONNECTIONS,
      }),
    );
  },
  release: ({ cacheKey }) => evictExternalPool(cacheKey),
  testConnection: async ({ accessMode, connection }) => {
    assertReadableCa(connection.ca);
    const cacheKey = `unsaved:${randomUUID()}`;
    const source = createExternalSource(
      externalConnectionOf(connection, connection.password, {
        accessMode,
        cacheKey,
        maxConnections: 1,
      }),
    );
    try {
      return await source.reader.test();
    } finally {
      await evictExternalPool(cacheKey);
    }
  },
  typeMap: postgresTypeMap,
};
