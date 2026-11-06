import { cn } from "cn";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import { DATA_SOURCE_KINDS } from "@repo/contract/data-source/kinds";

import { postgresSettingsOf } from "./connection-draft";

const PILL = "inline-flex h-5 items-center gap-1 rounded-md border px-1.5 text-xs font-medium";

/** "Connected" / "Error" with a status dot. */
export const StatusPill = ({ source }: { source: DataSource }) => (
  <span className={cn(PILL, "text-muted-foreground")} title={source.lastError ?? undefined}>
    <span
      className={cn(
        "size-1.5 rounded-full",
        source.status === "ok" ? "bg-emerald-500" : "bg-destructive",
      )}
    />
    {source.status === "ok" ? "Connected" : "Error"}
  </span>
);

/**
 * How many writes of the source's objects are still being recorded (their activity and the
 * values dataembed stores), when any are: they are recorded once the workspace is next used and
 * the database answers.
 */
export const PendingWritesPill = ({ source }: { source: DataSource }) =>
  source.pendingWrites > 0 ? (
    <span
      className={cn(PILL, "border-amber-500/40 text-amber-700 dark:text-amber-300")}
      title="Saved to the database, still being recorded in dataembed (activity and dataembed's own field values). They are recorded the next time this workspace is used and the database answers; a count that doesn't go down means it can't be reached."
    >
      {source.pendingWrites === 1
        ? "1 write being recorded"
        : `${source.pendingWrites} writes being recorded`}
    </span>
  ) : null;

/** "Built-in" for a kind nobody connects (the workspace database), else the kind's title. */
export const KindPill = ({ source }: { source: DataSource }) => {
  const kind = DATA_SOURCE_KINDS[source.kind];
  return (
    <span className={cn(PILL, "text-muted-foreground")}>
      {kind.connect === null ? "Built-in" : kind.title}
    </span>
  );
};

export const AccessPill = ({ source }: { source: DataSource }) => (
  <span
    className={cn(
      PILL,
      source.accessMode === "read_only"
        ? "text-muted-foreground"
        : "border-amber-500/40 text-amber-700 dark:text-amber-300",
    )}
  >
    {source.accessMode === "read_only" ? "Read-only" : "Read & write"}
  </span>
);

/**
 * `user@host:port/database` for a connected database, when the viewer may see where it is (the
 * server leaves the connection out for those who may not manage credentials).
 */
export const connectionSummary = (source: DataSource): string | null => {
  const settings = postgresSettingsOf(source);
  return settings
    ? `${settings.username}@${settings.host}:${settings.port}/${settings.database}`
    : null;
};
