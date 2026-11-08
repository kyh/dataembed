import { cn } from "cn";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import { DATA_SOURCE_KINDS } from "@repo/contract/data-source/kinds";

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
