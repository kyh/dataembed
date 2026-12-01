import type { BridgeStatus, SourceBridge } from "@repo/contract/bridge/bridge-schema";
import { cn } from "cn";

import { TimeAgo } from "#/components/app/time-ago.tsx";

const STATES: Record<BridgeStatus["state"], { dot: string; label: string }> = {
  expired: { dot: "bg-muted-foreground", label: "Pairing expired" },
  offline: { dot: "bg-amber-500", label: "Offline" },
  online: { dot: "bg-emerald-500", label: "Online" },
  outdated: { dot: "bg-amber-500", label: "Needs an update" },
  owner_left: { dot: "bg-destructive", label: "Owner left" },
  pairing: { dot: "animate-pulse bg-muted-foreground", label: "Waiting to pair" },
  revoked: { dot: "bg-destructive", label: "Revoked" },
};

const LastSeen = ({ status }: { status: BridgeStatus }) => {
  switch (status.state) {
    case "online":
    case "offline":
    case "outdated": {
      return status.lastSeenAt === null ? (
        <> · never seen</>
      ) : (
        <>
          {" · seen "}
          <TimeAgo value={status.lastSeenAt} />
        </>
      );
    }

    case "revoked": {
      return (
        <>
          {" "}
          <TimeAgo value={status.at} />
        </>
      );
    }

    case "pairing":
    case "expired":
    case "owner_left": {
      return null;
    }

    default: {
      return status satisfies never;
    }
  }
};

/** A bridge's state with when it was last seen, as one line. */
export const BridgeStatusLine = ({ status }: { status: BridgeStatus }) => {
  const shown = STATES[status.state];

  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn("size-1.5 shrink-0 rounded-full", shown.dot)} />
      <span>
        {shown.label}
        <LastSeen status={status} />
      </span>
    </span>
  );
};

/** What a data source shows of its bridge: its name and its state. */
export const BridgeState = ({ bridge }: { bridge: SourceBridge }) => (
  <span className="flex flex-col">
    <span className="truncate">{bridge.name}</span>
    <span className="text-xs text-muted-foreground">
      <BridgeStatusLine status={bridge.status} />
    </span>
  </span>
);
