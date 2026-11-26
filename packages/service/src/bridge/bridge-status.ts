import type { BridgeStatus } from "@repo/contract/bridge/bridge-schema";
import type { bridges } from "@repo/db/drizzle-schema";

export type BridgeRow = typeof bridges.$inferSelect;

/** The one reading of a bridge's row: what its credential, pairing and last poll come to now. */
export const bridgeStatusOf = (row: BridgeRow, ownerStands: boolean, now = new Date()) => {
  if (row.revokedAt !== null) {
    return { at: row.revokedAt.toISOString(), state: "revoked" } satisfies BridgeStatus;
  }

  if (!ownerStands) {
    return { state: "owner_left" } satisfies BridgeStatus;
  }

  if (row.pairingExpiresAt !== null) {
    return (
      row.pairingExpiresAt > now
        ? { expiresAt: row.pairingExpiresAt.toISOString(), state: "pairing" }
        : { state: "expired" }
    ) satisfies BridgeStatus;
  }

  if (row.lastSeenAt !== null && row.onlineUntil !== null && row.onlineUntil > now) {
    return { lastSeenAt: row.lastSeenAt.toISOString(), state: "online" } satisfies BridgeStatus;
  }

  if (row.outdatedAt !== null) {
    return { lastSeenAt: row.outdatedAt.toISOString(), state: "outdated" } satisfies BridgeStatus;
  }

  return {
    lastSeenAt: row.lastSeenAt?.toISOString() ?? null,
    state: "offline",
  } satisfies BridgeStatus;
};

/** A local source, and the computer whose bridge serves it: “Warehouse”, “Kim's MacBook”. */
export interface BridgedPlace {
  computer: string;
  source: string;
}

/** Why reads and writes of a local source are refused, or null while its computer is online. */
export const bridgeRefusalOf = ({ computer, source }: BridgedPlace, status: BridgeStatus) => {
  const on = `${source} is on ${computer}`;

  switch (status.state) {
    case "online": {
      return null;
    }

    case "offline": {
      return `${on}, which is offline. Start its bridge there (open the Mac app, or run pnpm bridge).`;
    }

    case "outdated": {
      return `${on}, whose bridge is out of date: update it there (update the Mac app, or git pull, then pnpm bridge).`;
    }

    case "pairing":
    case "expired": {
      return `${on}, whose bridge isn't paired yet: confirm its pairing, or run pnpm bridge there again.`;
    }

    case "revoked": {
      return `${on}, whose bridge was revoked: pair it again (run pnpm bridge there, or Use this Mac in the Mac app).`;
    }

    case "owner_left": {
      return `${on}, whose bridge stopped: the member who paired it left the workspace. Pair it again (run pnpm bridge there, or Use this Mac in the Mac app).`;
    }

    default: {
      const exhaustive: never = status;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};
