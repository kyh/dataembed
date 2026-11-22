import type { BridgeStatus } from "@repo/contract/bridge/bridge-schema";
import type { bridge } from "@repo/db/drizzle-schema";

export type BridgeRow = typeof bridge.$inferSelect;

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

  return {
    lastSeenAt: row.lastSeenAt?.toISOString() ?? null,
    state: "offline",
  } satisfies BridgeStatus;
};

/**
 * Why reads and writes through a bridge are refused, or null while it is online. `subject` names it:
 * “Warehouse's bridge”.
 */
export const bridgeRefusalOf = (subject: string, status: BridgeStatus) => {
  switch (status.state) {
    case "online": {
      return null;
    }

    case "offline": {
      return `${subject} is offline. Start it on its computer (pnpm bridge run, or open the Mac app).`;
    }

    case "pairing":
    case "expired": {
      return `${subject} isn't paired yet: pair it on its computer from Settings → Data sources.`;
    }

    case "revoked": {
      return `${subject} was revoked: pair it again in Settings → Data sources.`;
    }

    case "owner_left": {
      return `${subject} stopped: the member who paired it left the workspace. Pair it again in Settings → Data sources.`;
    }

    default: {
      throw status satisfies never;
    }
  }
};
