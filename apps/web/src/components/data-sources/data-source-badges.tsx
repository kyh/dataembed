import { cn } from "cn";

import type {
  AccessMode,
  DataSource,
  SourceHealth,
} from "@repo/contract/data-source/data-source-schema";

/** How often a page showing a syncing source reads it again, until the sync ends. */
export const SYNC_POLL_MS = 2000;

const PILL = "inline-flex h-5 items-center gap-1 rounded-md border px-1.5 text-xs font-medium";

const HEALTH_PILLS: Record<SourceHealth["state"], { dot: string; label: string }> = {
  connection_failed: { dot: "bg-destructive", label: "Can't connect" },
  credentials_unreadable: { dot: "bg-destructive", label: "Password unreadable" },
  ok: { dot: "bg-emerald-500", label: "Connected" },
  sync_failed: { dot: "bg-amber-500", label: "Sync failed" },
  syncing: { dot: "animate-pulse bg-muted-foreground", label: "Syncing" },
};

/** What needs fixing, or null when nothing does. */
export const healthProblem = (health: SourceHealth) => {
  switch (health.state) {
    case "ok":
    case "syncing": {
      return null;
    }
    case "sync_failed":
    case "connection_failed": {
      return health.message;
    }
    case "credentials_unreadable": {
      return "The saved password can't be read anymore: this server's encryption key changed.";
    }
    default: {
      throw health satisfies never;
    }
  }
};

export const StatusPill = ({ source }: { source: DataSource }) => {
  const pill = HEALTH_PILLS[source.health.state];
  return (
    <span
      className={cn(PILL, "text-muted-foreground")}
      title={healthProblem(source.health) ?? undefined}
    >
      <span className={cn("size-1.5 rounded-full", pill.dot)} />
      {pill.label}
    </span>
  );
};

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
