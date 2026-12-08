import { ORPCError } from "@orpc/server";
import type { SourceBridge } from "@repo/contract/bridge/bridge-schema";
import type {
  SourceHealth,
  TestConnectionResult,
} from "@repo/contract/data-source/data-source-schema";
import { and, eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import type { DbExecutor } from "@repo/db/drizzle-client";
import { dataSources } from "@repo/db/drizzle-schema";

import { bridgeRefusalOf } from "../bridge/bridge-status.ts";
import { toClientError } from "../errors.ts";
import { connectionKindOf } from "../postgres/errors.ts";
import type { DataSourceRow } from "./data-source-dto.ts";
import { canOpenSecrets } from "./secrets.ts";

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

/**
 * A sync's outcome names the claim it ran under (`startedAt`), which is also its version: claims
 * only grow, and a sync read its tables after it claimed.
 */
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
  "id" | "introspectedAt" | "workspaceId" | "syncClaimedAt" | "syncFailedAt"
>;

const cutoffOf = (trigger: SyncTrigger, now: Date) =>
  trigger === "asked" ? null : new Date(now.getTime() - WINDOWS[trigger]);

const isDue = (source: SyncCandidate, cutoff: Date) => {
  const times = [source.introspectedAt, source.syncClaimedAt, source.syncFailedAt].flatMap((at) =>
    at === null ? [] : [at.getTime()],
  );

  return times.length === 0 || Math.max(...times) < cutoff.getTime();
};

/** Whether `trigger` would claim the source as it was read. An asked sync is not a matter of due. */
export const isSyncDue = (
  source: SyncCandidate,
  trigger: Exclude<SyncTrigger, "asked">,
  now = new Date(),
) => isDue(source, new Date(now.getTime() - WINDOWS[trigger]));

type SyncMoment = typeof dataSources.introspectedAt;

type SyncFailure = typeof dataSources.syncError | typeof dataSources.syncFailedAt;

const later = (at: SyncMoment) => sql`${at} + interval '1 millisecond'`;

/** One conditional UPDATE, so of the requests that find a source due at once only one syncs it. */
export const startSync = async (source: SyncCandidate, trigger: SyncTrigger) => {
  const startedAt = new Date();
  const cutoff = cutoffOf(trigger, startedAt);

  if (cutoff !== null && !isDue(source, cutoff)) {
    return null;
  }

  const lastActivity = sql`greatest(${dataSources.introspectedAt}, ${dataSources.syncClaimedAt}, ${dataSources.syncFailedAt})`;

  const due =
    cutoff === null
      ? undefined
      : sql`coalesce(${lastActivity} < ${cutoff.toISOString()}::timestamptz, true)`;

  const claim = sql`greatest(date_trunc('milliseconds', clock_timestamp()), ${later(dataSources.syncClaimedAt)}, ${later(dataSources.introspectedAt)}, ${later(dataSources.syncFailedAt)})`;

  const [claimed] = await db
    .update(dataSources)
    .set({ syncClaimedAt: claim })
    .where(and(eq(dataSources.workspaceId, source.workspaceId), eq(dataSources.id, source.id), due))
    .returning();

  return claimed?.syncClaimedAt ? { source: claimed, startedAt: claimed.syncClaimedAt } : null;
};

const failureMessage = (cause: unknown) => {
  const failure = toClientError(cause);

  return failure instanceof ORPCError
    ? failure.message
    : "Its tables couldn't be read. Sync it to try again.";
};

const connected = (now: Date) => ({
  checkedAt: now,
  connectionError: null,
  connectionErrorKind: null,
});

const columnsOf = (event: HealthEvent, now: Date) => {
  switch (event.kind) {
    case "checked": {
      if (event.result.ok) {
        return connected(now);
      }

      return event.result.kind === "bridge_offline"
        ? null
        : {
            checkedAt: now,
            connectionError: event.result.message,
            connectionErrorKind: event.result.kind,
          };
    }

    case "synced": {
      return { ...connected(now), introspectedAt: event.startedAt };
    }

    case "syncFailed": {
      const kind = connectionKindOf(event.cause);

      if (kind === "bridge_offline") {
        return {};
      }

      const failed = { syncError: failureMessage(event.cause), syncFailedAt: event.startedAt };

      return kind === "ddl_rights"
        ? {
            ...failed,
            checkedAt: now,
            connectionError: failed.syncError,
            connectionErrorKind: kind,
          }
        : failed;
    }

    default: {
      const exhaustive: never = event;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const at = (moment: Date) => sql`${moment.toISOString()}::timestamptz`;

const notSuperseded = (startedAt: Date) =>
  sql`coalesce(${dataSources.introspectedAt} < ${at(startedAt)}, true)`;

const notOutlived = (startedAt: Date) =>
  sql`coalesce(${dataSources.syncFailedAt} < ${at(startedAt)}, true)`;

const released = (startedAt: Date) =>
  sql`case when ${dataSources.syncClaimedAt} = ${at(startedAt)} then null else ${dataSources.syncClaimedAt} end`;

const unlessFailedLater = (startedAt: Date, column: SyncFailure) =>
  sql`case when ${dataSources.syncFailedAt} > ${at(startedAt)} then ${column} end`;

const syncColumnsOf = (event: Exclude<HealthEvent, { kind: "checked" }>) =>
  event.kind === "synced"
    ? {
        syncClaimedAt: released(event.startedAt),
        syncError: unlessFailedLater(event.startedAt, dataSources.syncError),
        syncFailedAt: unlessFailedLater(event.startedAt, dataSources.syncFailedAt),
      }
    : { syncClaimedAt: released(event.startedAt) };

/**
 * A sync refused for a role that could change the schema fails the connection too, since its fix
 * is another role, which a test confirms; it still counts as a failed sync, so it isn't due again
 * at once. Dropped (false) once its connection was replaced: evidence about the old one says nothing of the
 * new. A sync's outcome is dropped too once a sync claimed after it has committed: that one read
 * the tables later, so its tables and its outcome stand. A claim ends with its own sync alone, so
 * one that fails leaves an earlier sync still reading to commit unannounced. A bridge's absence is
 * never recorded (a check's is dropped, a sync's only releases its claim): `sourceHealthOf` reads
 * it live.
 */
export const saveHealth = async (
  source: Pick<DataSourceRow, "id" | "workspaceId" | "connectionVersion">,
  event: HealthEvent,
  executor: DbExecutor = db,
) => {
  const columns = columnsOf(event, new Date());

  if (columns === null) {
    return false;
  }

  const written = await executor
    .update(dataSources)
    .set(event.kind === "checked" ? columns : { ...columns, ...syncColumnsOf(event) })
    .where(
      and(
        eq(dataSources.workspaceId, source.workspaceId),
        eq(dataSources.id, source.id),
        eq(dataSources.connectionVersion, source.connectionVersion),
        event.kind === "checked" ? undefined : notSuperseded(event.startedAt),
        event.kind === "syncFailed" ? notOutlived(event.startedAt) : undefined,
      ),
    )
    .returning({ id: dataSources.id });

  return written.length > 0;
};

/** A claim older than the lease is a crashed sync's, so it no longer counts. */
export const isSyncing = (source: Pick<DataSourceRow, "syncClaimedAt">, now = new Date()) =>
  source.syncClaimedAt !== null && now.getTime() - source.syncClaimedAt.getTime() < STALE_SYNC_MS;

/** The worst cause first. */
export const healthOf = async (row: DataSourceRow, now = new Date()) => {
  if (!(await canOpenSecrets(row))) {
    return { state: "credentials_unreadable" } satisfies SourceHealth;
  }

  if (row.connectionError !== null && row.connectionErrorKind !== null) {
    return {
      at: row.checkedAt.toISOString(),
      kind: row.connectionErrorKind,
      message: row.connectionError,
      state: "connection_failed",
    } satisfies SourceHealth;
  }

  if (row.syncClaimedAt !== null && isSyncing(row, now)) {
    return { since: row.syncClaimedAt.toISOString(), state: "syncing" } satisfies SourceHealth;
  }

  if (row.syncError !== null && row.syncFailedAt !== null) {
    return {
      at: row.syncFailedAt.toISOString(),
      message: row.syncError,
      state: "sync_failed",
    } satisfies SourceHealth;
  }

  return { state: "ok" } satisfies SourceHealth;
};

/** A bridged source's health: its bridge's refusal comes before what was last recorded of it. */
export const sourceHealthOf = async (
  row: DataSourceRow,
  bridge: SourceBridge | null,
  now = new Date(),
) => {
  const recorded = await healthOf(row, now);

  const refusal =
    bridge === null
      ? null
      : bridgeRefusalOf({ computer: bridge.name, source: row.name }, bridge.status);

  return recorded.state === "credentials_unreadable" || refusal === null
    ? recorded
    : ({ message: refusal, state: "bridge_offline" } satisfies SourceHealth);
};
