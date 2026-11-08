import { cn } from "cn";

import type { AccessMode, DataSource } from "@repo/contract/data-source/data-source-schema";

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

/** "Sample" for dataembed's sample database, else "PostgreSQL". */
export const SourcePill = ({ source }: { source: DataSource }) => (
  <span className={cn(PILL, "text-muted-foreground")}>
    {source.sample === null ? "PostgreSQL" : "Sample"}
  </span>
);

const ACCESS_LABELS: Record<AccessMode, string> = {
  read_only: "Read-only",
  read_write: "Read & write",
  schema_write: "Rows & schema",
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
    {ACCESS_LABELS[source.accessMode]}
  </span>
);
