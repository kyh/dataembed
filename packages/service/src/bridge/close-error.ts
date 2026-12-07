import type { CloseReason } from "@repo/contract/bridge/bridge-frames";
import { bridgeCloseCodeSchema } from "@repo/contract/bridge/bridge-protocol";

import { kindOfCode } from "../postgres/connect.ts";
import { connectionError, passwordAsked } from "../postgres/errors.ts";
import type { BridgeRoute } from "./bridge-session.ts";

/** “Warehouse is on Kim's MacBook”: how every refusal of a local source begins. */
export const placeOf = (route: BridgeRoute) => `${route.source} is on ${route.computer}`;

const whereOf = (route: BridgeRoute) => `${route.target.host}:${route.target.port}`;

const refusedBy = (route: BridgeRoute, reason: CloseReason) =>
  `${placeOf(route)}, whose bridge refused: ${reason.message}`;

const ownCloseError = (route: BridgeRoute, reason: CloseReason) => {
  const parsed = bridgeCloseCodeSchema.safeParse(reason.code);

  if (!parsed.success) {
    return null;
  }

  const code = parsed.data;

  switch (code) {
    case "NEEDS_SECRETS": {
      return passwordAsked(
        `${placeOf(route)}, which has no password for ${whereOf(route)}: enter it, and it's kept on ${route.computer} alone.`,
        route.sourceId,
      );
    }

    case "AUTH": {
      return passwordAsked(
        `${placeOf(route)}, whose database refused the password kept there for ${whereOf(route)} (${reason.message}): enter the right one, and it replaces it on ${route.computer}.`,
        route.sourceId,
      );
    }

    case "STOPPED": {
      return connectionError(
        "bridge_offline",
        `${placeOf(route)}, which is offline: its bridge stopped.`,
      );
    }

    case "BLOCKED": {
      return connectionError("blocked_host", refusedBy(route, reason));
    }

    case "TLS": {
      return connectionError("tls", refusedBy(route, reason));
    }

    case "ERROR":
    case "IDLE":
    case "LOST": {
      return connectionError("unknown", refusedBy(route, reason));
    }

    default: {
      const exhaustive: never = code;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const socketKindOf = (code: string) =>
  kindOfCode(code) ?? (code === "ABORT_ERR" ? "timeout" : null);

/**
 * Why a tunnel's bridge closed it, as the error the statement fails with. The bridge's own codes
 * each say what to do; a socket's code reads as a direct connection's does; a plain close reads
 * as unreachable.
 */
export const closeError = (route: BridgeRoute, reason: CloseReason | null) => {
  if (reason === null) {
    return connectionError("unreachable", `${placeOf(route)}, whose bridge closed the connection.`);
  }

  const own = ownCloseError(route, reason);

  if (own !== null) {
    return own;
  }

  const kind = socketKindOf(reason.code);

  if (kind === "unreachable" || kind === "timeout") {
    return connectionError(
      kind,
      `${placeOf(route)}, whose bridge couldn't reach ${whereOf(route)} there (${reason.code}). Check that the database, or the VPN or tunnel it is reached through, is running there.`,
    );
  }

  return connectionError(kind ?? "unknown", refusedBy(route, reason));
};
