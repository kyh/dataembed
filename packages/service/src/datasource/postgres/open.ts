/**
 * Opening a Postgres source: a customer database (`createExternalSource`) or a workspace
 * database on our own (`createManagedSource`). Both are cheap to open per call: the pool behind
 * them is shared, resolved on first use.
 */
import type { SourceHandle } from "../handle";
import type { Admit } from "./operation";
import { operationsOf } from "./operation";
import type { ExternalConnection, ExternalPoolOptions } from "./pool-cache";
import { evictExternalPool, getExternalPool, getManagedPool } from "./pool-cache";
import { createPostgresReader } from "./reader";
import { createPostgresWriter } from "./writer";

/** Statement timeout for the workspace database (our own database). */
const MANAGED_STATEMENT_TIMEOUT_MS = 15_000;

/**
 * A customer database. Its pool is resolved lazily (DNS, SSRF check, pinning) and shared through
 * the pool cache by `connection.cacheKey`; a connection failure, or any failed `test`, forgets
 * that pool so the next call starts fresh. Evict it (`evictExternalPool`) when the source is
 * deleted or its credentials change, not after each request.
 */
export const createExternalSource = (
  connection: ExternalConnection,
  options: ExternalPoolOptions = {},
): SourceHandle => {
  const operations = operationsOf(
    {
      forget: () => {
        void evictExternalPool(connection.cacheKey);
      },
      pool: () => getExternalPool(connection, options),
    },
    { accessMode: connection.accessMode, statementTimeoutMs: connection.statementTimeoutMs },
  );
  return {
    reader: createPostgresReader(operations),
    writer: createPostgresWriter(operations),
  };
};

/**
 * A workspace database: our own database through the shared managed pool (trusted: no SSRF
 * check), read-write. `admit` gates each transaction (the workspace's share of the pool).
 */
export const createManagedSource = (admit: Admit): SourceHandle => {
  const operations = operationsOf(
    {
      forget: () => {
        // The managed pool is process-wide: a failed connection doesn't retire it.
      },
      pool: () => Promise.resolve(getManagedPool()),
    },
    { accessMode: "read_write", admit, statementTimeoutMs: MANAGED_STATEMENT_TIMEOUT_MS },
  );
  return {
    reader: createPostgresReader(operations),
    writer: createPostgresWriter(operations),
  };
};
