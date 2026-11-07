/**
 * The workspace database (`managed`): a schema of our own database, opened on the shared managed
 * pool, whose objects and fields are tables and columns dataembed makes (DDL).
 *
 * Every workspace's database shares that one small pool. Each holds at most
 * `MANAGED_SHARE_PER_WORKSPACE` of its connections at once, handed out round-robin across
 * workspaces (`semaphore.ts`), so one workspace's bulk writes or slow reads wait on its own share
 * and never hold up another workspace's records. A transaction that waits longer than
 * `MANAGED_SHARE_WAIT_MS` for its share fails as a timeout, before anything is written. Our
 * database unavailable is an outage (`unavailable`), not the source refusing the operation.
 */
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { managedConnection } from "@repo/contract/data-source/kinds/managed";

import { createSemaphore } from "../../semaphore";
import { DataSourceError, timeoutError, unavailableError } from "../errors";
import { managedSchemaManager } from "../managed/schema-manager";
import { isDatabaseUnavailable } from "../postgres/driver-error";
import type { Admit } from "../postgres/operation";
import { createManagedSource } from "../postgres/open";
import { MANAGED_POOL_SIZE } from "../postgres/pool-cache";
import { postgresTypeMap } from "../postgres/type-map";
import type { DataSourceKindServer, HostedKindMembers } from "./kind-server";

/** Managed-pool connections one workspace may hold at once (of `MANAGED_POOL_SIZE`). */
export const MANAGED_SHARE_PER_WORKSPACE = 2;
/** Longest wait for a workspace's share of the managed pool. */
const MANAGED_SHARE_WAIT_MS = 10_000;

const managedShare = createSemaphore(MANAGED_POOL_SIZE, { perKeyMax: MANAGED_SHARE_PER_WORKSPACE });

/**
 * Admits a workspace's transactions within its share (see the module comment). Our database
 * unavailable is an outage (`unavailable`); a COMMIT whose outcome is unknown stays so.
 */
const shareOf =
  (organizationId: string): Admit =>
  async (transaction) => {
    const wait = AbortSignal.timeout(MANAGED_SHARE_WAIT_MS);
    try {
      return await managedShare.use(transaction, { key: organizationId, signal: wait });
    } catch (error) {
      // Only waiting for the share fails with the signal's reason; the transaction's own errors
      // pass through.
      if (error === wait.reason) {
        throw timeoutError(error instanceof Error ? error : undefined);
      }
      if (
        error instanceof DataSourceError &&
        error.code !== "outcome_unknown" &&
        isDatabaseUnavailable(error)
      ) {
        throw unavailableError(error);
      }
      throw error;
    }
  };

const schemaOf = (connection: JsonObject) =>
  managedConnection.omit({ kind: true }).parse(connection).schema;

export const managedKindServer: DataSourceKindServer<true> & HostedKindMembers = {
  ddl: { schemaOf },
  open: ({ organizationId }) => {
    const handle = createManagedSource(shareOf(organizationId));
    return {
      ...handle,
      reader: {
        ...handle.reader,
        // Our own role: what a connected database's test warns about isn't the workspace's to fix.
        test: async () => {
          const result = await handle.reader.test();
          return result.ok ? { ...result, warnings: [] } : result;
        },
      },
    };
  },
  release: ({ connection }) => managedSchemaManager.dropSchema(schemaOf(connection)),
  typeMap: postgresTypeMap,
};
