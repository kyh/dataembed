// A source's health is evidence per cause, each written whole by one guarded UPDATE here and read
// through one verdict, so a test can't hide a failed sync, nor a sync a failed test.
import type {
  SourceHealth,
  TestConnectionResult,
} from "@repo/contract/data-source/data-source-schema";
import { and, eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { dataSource } from "@repo/db/drizzle-schema";
import { ORPCError } from "@orpc/server";

import type { DbExecutor } from "./db-executor";
import type { DataSourceRow } from "./dto";
import { toClientError } from "./errors";
import { canOpenSecrets } from "./sources";

/** How long a source's tables are taken as read when listed, and how long a sync's claim holds. */
export const STALE_SYNC_MS = 5 * 60 * 1000;

/** The sync a vanished table's statement asks for is then already done, or under way. */
export const MISMATCH_RESYNC_MS = 30 * 1000;

/** asked: always starts. listed, mismatch: only when nothing was claimed, committed or failed within its window. */
export type SyncTrigger = "asked" | "listed" | "mismatch";

const WINDOWS = {
  listed: STALE_SYNC_MS,
  mismatch: MISMATCH_RESYNC_MS,
} satisfies Record<Exclude<SyncTrigger, "asked">, number>;

/** A sync's outcome names the claim it ran under (`startedAt`): only that claim's holder ends it. */
export type HealthEvent =
  | { kind: "checked"; result: TestConnectionResult }
  | { kind: "synced"; startedAt: Date }
  | { cause: unknown; kind: "syncFailed"; startedAt: Date };

export interface SyncAttempt {
  source: DataSourceRow;
  startedAt: Date;
}

export type SyncCandidate = Pick<
  DataSourceRow,
  "id" | "introspectedAt" | "organizationId" | "syncClaimedAt" | "syncFailedAt"
>;

type HealthColumns = Pick<
  Partial<typeof dataSource.$inferInsert>,
  | "checkedAt"
  | "connectionError"
  | "connectionErrorKind"
  | "introspectedAt"
  | "syncClaimedAt"
  | "syncError"
  | "syncFailedAt"
>;

const cutoffOf = (trigger: SyncTrigger, now: Date) =>
  trigger === "asked" ? null : new Date(now.getTime() - WINDOWS[trigger]);

/** In memory, the same test as the claim's SQL guard: most callers then skip the UPDATE. */
const isDue = (source: SyncCandidate, cutoff: Date) => {
  const times = [source.introspectedAt, source.syncClaimedAt, source.syncFailedAt].flatMap((at) =>
    at === null ? [] : [at.getTime()],
  );
  return times.length === 0 || Math.max(...times) < cutoff.getTime();
};

/** One conditional UPDATE, so of the requests that find a source due at once only one syncs it. */
export const startSync = async (
  source: SyncCandidate,
  trigger: SyncTrigger,
): Promise<SyncAttempt | null> => {
  const startedAt = new Date();
  const cutoff = cutoffOf(trigger, startedAt);
  if (cutoff !== null && !isDue(source, cutoff)) {
    return null;
  }
  // `greatest` skips nulls, so it is null only for a source never synced, claimed or failed.
  const lastActivity = sql`greatest(${dataSource.introspectedAt}, ${dataSource.syncClaimedAt}, ${dataSource.syncFailedAt})`;
  const due =
    cutoff === null
      ? undefined
      : sql`coalesce(${lastActivity} < ${cutoff.toISOString()}::timestamptz, true)`;
  // The claim is the sync's fencing token (`recordHealth`), so it is later than the one it
  // replaces even when both fall in one millisecond.
  const claim = sql`greatest(${startedAt.toISOString()}::timestamptz, ${dataSource.syncClaimedAt} + interval '1 millisecond')`;
  const [claimed] = await db
    .update(dataSource)
    .set({ syncClaimedAt: claim })
    .where(
      and(eq(dataSource.organizationId, source.organizationId), eq(dataSource.id, source.id), due),
    )
    .returning();
  return claimed?.syncClaimedAt ? { source: claimed, startedAt: claimed.syncClaimedAt } : null;
};

const failureMessage = (cause: unknown) => {
  const failure = toClientError(cause);
  return failure instanceof ORPCError
    ? failure.message
    : "Its tables couldn't be read. Sync it to try again.";
};

const connected = (now: Date): HealthColumns => ({
  checkedAt: now,
  connectionError: null,
  connectionErrorKind: null,
});

const columnsOf = (event: HealthEvent, now: Date): HealthColumns => {
  switch (event.kind) {
    case "checked": {
      return event.result.ok
        ? connected(now)
        : {
            checkedAt: now,
            connectionError: event.result.message,
            connectionErrorKind: event.result.kind,
          };
    }
    // A committed sync proves the connection too.
    case "synced": {
      return {
        ...connected(now),
        introspectedAt: event.startedAt,
        syncClaimedAt: null,
        syncError: null,
        syncFailedAt: null,
      };
    }
    case "syncFailed": {
      return { syncClaimedAt: null, syncError: failureMessage(event.cause), syncFailedAt: now };
    }
    default: {
      throw event satisfies never;
    }
  }
};

/**
 * Dropped (false) once its connection was replaced: evidence about the old one says nothing of the
 * new. A sync's outcome is dropped too once a later sync claimed the source: that one's stands.
 */
export const recordHealth = async (
  source: Pick<DataSourceRow, "id" | "organizationId" | "secretVersion">,
  event: HealthEvent,
  executor: DbExecutor = db,
): Promise<boolean> => {
  const written = await executor
    .update(dataSource)
    .set(columnsOf(event, new Date()))
    .where(
      and(
        eq(dataSource.organizationId, source.organizationId),
        eq(dataSource.id, source.id),
        eq(dataSource.secretVersion, source.secretVersion),
        event.kind === "checked" ? undefined : eq(dataSource.syncClaimedAt, event.startedAt),
      ),
    )
    .returning({ id: dataSource.id });
  return written.length > 0;
};

/** A claim older than the lease is a crashed sync's, so it no longer counts. */
export const isSyncing = (source: Pick<DataSourceRow, "syncClaimedAt">, now = new Date()) =>
  source.syncClaimedAt !== null && now.getTime() - source.syncClaimedAt.getTime() < STALE_SYNC_MS;

/** The worst cause first. */
export const healthOf = (row: DataSourceRow, now = new Date()): SourceHealth => {
  if (!canOpenSecrets(row)) {
    return { state: "credentials_unreadable" };
  }
  if (row.connectionError !== null && row.connectionErrorKind !== null) {
    return {
      at: row.checkedAt.toISOString(),
      kind: row.connectionErrorKind,
      message: row.connectionError,
      state: "connection_failed",
    };
  }
  if (row.syncClaimedAt !== null && isSyncing(row, now)) {
    return { since: row.syncClaimedAt.toISOString(), state: "syncing" };
  }
  if (row.syncError !== null && row.syncFailedAt !== null) {
    return { at: row.syncFailedAt.toISOString(), message: row.syncError, state: "sync_failed" };
  }
  return { state: "ok" };
};
