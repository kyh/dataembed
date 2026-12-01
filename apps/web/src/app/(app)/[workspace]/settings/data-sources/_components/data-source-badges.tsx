import { ACCESS_MODE_LABELS, canWriteRows } from "@repo/contract/data-source/data-source-schema";
import type { DataSource, SourceHealth } from "@repo/contract/data-source/data-source-schema";
import { cn } from "cn";

import { Flag } from "#/components/settings/flag.tsx";

const HEALTH_PILLS: Record<SourceHealth["state"], { dot: string; label: string }> = {
  bridge_offline: { dot: "bg-amber-500", label: "Bridge offline" },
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
    case "connection_failed":
    case "bridge_offline": {
      return health.message;
    }

    case "credentials_unreadable": {
      return "The saved password can't be read anymore: this server's encryption key changed.";
    }

    default: {
      const exhaustive: never = health;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

export const StatusPill = ({ source }: { source: DataSource }) => {
  const pill = HEALTH_PILLS[source.health.state];

  return (
    <Flag title={healthProblem(source.health) ?? undefined}>
      <span className={cn("size-1.5 rounded-full", pill.dot)} />
      {pill.label}
    </Flag>
  );
};

const sourceKind = (source: DataSource) => {
  if (source.sample !== null) {
    return "Sample";
  }

  if (source.bridge === null) {
    return "PostgreSQL, in the cloud";
  }

  const { name, status } = source.bridge;

  return `Local, on ${name} (${status.state === "online" ? "online" : "away"})`;
};

/** "Sample" for dataembed's sample database; else in the cloud, or local on the computer it names. */
export const SourcePill = ({ source }: { source: DataSource }) => <Flag>{sourceKind(source)}</Flag>;

export const AccessPill = ({ source }: { source: DataSource }) => (
  <Flag tone={canWriteRows(source.accessMode) ? "warn" : "muted"}>
    {ACCESS_MODE_LABELS[source.accessMode]}
  </Flag>
);
