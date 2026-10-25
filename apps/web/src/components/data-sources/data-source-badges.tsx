import { cn } from "cn";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";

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

export const KindPill = ({ source }: { source: DataSource }) => (
  <span className={cn(PILL, "text-muted-foreground")}>
    {source.kind === "managed" ? "Built-in" : "Postgres"}
  </span>
);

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
 * Where a connected source lives, when the viewer may see it: the server leaves the connection
 * fields out (null) for members, and for the built-in source.
 */
export const connectionAddress = ({ database, host, port, sslMode, username }: DataSource) =>
  database === null || host === null || port === null || sslMode === null || username === null
    ? null
    : { database, host, port, sslMode, username };

/** `user@host:port/database` for a connected source; nothing when the viewer can't see it. */
export const connectionSummary = (source: DataSource): string | null => {
  if (source.kind === "managed") {
    return "dataembed's own Postgres";
  }
  const address = connectionAddress(source);
  return address ? `${address.username}@${address.host}:${address.port}/${address.database}` : null;
};
