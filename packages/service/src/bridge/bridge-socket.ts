import { randomUUID } from "node:crypto";
import { Duplex } from "node:stream";
import type { ReadableStreamDefaultController } from "node:stream/web";
import { ReadableStream, WritableStream } from "node:stream/web";

import type { CloseReason, Frame } from "@repo/contract/bridge/bridge-frames";
import {
  closeFrame,
  closeReasonOf,
  dataFrames,
  FrameError,
  frameOrder,
} from "@repo/contract/bridge/bridge-frames";
import type { ConnectionErrorKind } from "@repo/contract/data-source/data-source-schema";

import { connectionError } from "../postgres/errors";
import type { RelayBridge } from "./relay";
import { sendFrames, takeFrames, tunnelChannel } from "./relay";
import type { Wakeup } from "./relay-listener";
import { listenFor } from "./relay-listener";

/** How a data source reaches its database through a bridge: what the socket needs to say why not. */
export interface BridgeRoute {
  bridge: RelayBridge;
  /** Names it in refusals: “Warehouse's bridge”, or “The bridge Kim's Mac” for details not saved. */
  subject: string;
  /** Null while it is online; read again whenever the bridge goes quiet. */
  refusal: () => Promise<string | null>;
  target: { host: string; port: number };
}

const OPEN_TIMEOUT_MS = 10_000;
const QUIET_CHECK_MS = 5000;

const UNREACHABLE_CODES = new Set([
  "EAI_AGAIN",
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTDOWN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "EPIPE",
]);

const kindOfClose = (code: string) => {
  if (UNREACHABLE_CODES.has(code)) {
    return "unreachable" satisfies ConnectionErrorKind;
  }

  if (code === "ETIMEDOUT") {
    return "timeout" satisfies ConnectionErrorKind;
  }

  if (code === "BLOCKED" || code === "TARGET") {
    return "blocked_host" satisfies ConnectionErrorKind;
  }

  return code === "STOPPED" ? "bridge_offline" : ("unknown" satisfies ConnectionErrorKind);
};

const closeError = (route: BridgeRoute, reason: CloseReason) => {
  const kind = kindOfClose(reason.code);
  const where = `${route.target.host}:${route.target.port}`;

  switch (kind) {
    case "bridge_offline": {
      return connectionError(kind, `${route.subject} is offline: it stopped.`);
    }

    case "unreachable":
    case "timeout": {
      return connectionError(
        kind,
        `${route.subject} couldn't reach ${where} from its computer (${reason.code}). Check that the database, or sdm or Tailscale, is running there.`,
      );
    }

    default: {
      return connectionError(kind, `${route.subject} refused: ${reason.message}`);
    }
  }
};

type ReadyState = "closed" | "open" | "opening";

interface Tunnel {
  awaitingSince: number | null;
  closed: boolean;
  id: string;
  readyState: ReadyState;
  sent: number;
}

const send = async (route: BridgeRoute, tunnel: Tunnel, bytes: Uint8Array) => {
  const frames = dataFrames(tunnel.id, tunnel.sent, bytes);
  tunnel.sent += frames.length;
  tunnel.awaitingSince ??= Date.now();
  await sendFrames(route.bridge, "to_bridge", frames);
};

const close = async (route: BridgeRoute, tunnel: Tunnel) => {
  if (tunnel.closed) {
    return;
  }

  tunnel.closed = true;
  tunnel.readyState = "closed";
  const seq = tunnel.sent;
  tunnel.sent += 1;
  await sendFrames(route.bridge, "to_bridge", [closeFrame(tunnel.id, seq)]);
};

interface Ends {
  incoming: ReadableStreamDefaultController<Uint8Array<ArrayBuffer>>;
  opened: PromiseWithResolvers<undefined>;
  socket: Duplex;
}

const receive = (route: BridgeRoute, tunnel: Tunnel, ends: Ends, frame: Frame) => {
  switch (frame.kind) {
    case "open": {
      tunnel.readyState = "open";
      ends.opened.resolve(undefined);
      break;
    }

    case "data": {
      tunnel.awaitingSince = null;
      ends.incoming.enqueue(new Uint8Array(frame.payload));
      break;
    }

    case "close": {
      tunnel.closed = true;
      tunnel.readyState = "closed";
      const reason = closeReasonOf(frame);
      const failure = reason === null ? connectionError("unreachable") : closeError(route, reason);
      ends.opened.reject(failure);

      if (reason === null) {
        ends.incoming.close();
        ends.socket.destroy();
      } else {
        ends.socket.destroy(failure);
      }

      break;
    }

    default: {
      frame.kind satisfies never;
    }
  }
};

const quietRefusal = async (route: BridgeRoute, tunnel: Tunnel) => {
  if (tunnel.awaitingSince === null || Date.now() - tunnel.awaitingSince < QUIET_CHECK_MS) {
    return null;
  }

  tunnel.awaitingSince = Date.now();

  return await route.refusal();
};

const pumpError = (route: BridgeRoute, error: Error | null) =>
  error instanceof FrameError
    ? connectionError("unreachable", `${route.subject} lost bytes: ${error.message}`)
    : connectionError("unreachable", undefined, error ?? undefined);

const pump = async (route: BridgeRoute, tunnel: Tunnel, ends: Ends, wakeup: Wakeup) => {
  const order = frameOrder();

  try {
    while (!ends.socket.destroyed) {
      const frames = await takeFrames(route.bridge, "to_server", tunnel.id);

      for (const frame of frames.flatMap(order)) {
        receive(route, tunnel, ends, frame);
      }

      if (frames.length === 0) {
        const refusal = await quietRefusal(route, tunnel);

        if (refusal !== null) {
          ends.socket.destroy(connectionError("bridge_offline", refusal));

          return;
        }

        await wakeup.next(QUIET_CHECK_MS);
      }
    }
  } catch (error) {
    const failure = pumpError(route, error instanceof Error ? error : null);
    ends.opened.reject(failure);
    ends.socket.destroy(failure);
  }
};

const awaitOpen = async (route: BridgeRoute, tunnel: Tunnel, ends: Ends) => {
  const timer = setTimeout(() => {
    const failure = connectionError(
      "timeout",
      `${route.subject} didn't answer: check that it is running.`,
    );

    ends.opened.reject(failure);
    ends.socket.destroy(failure);
  }, OPEN_TIMEOUT_MS);

  try {
    await sendFrames(route.bridge, "to_bridge", [
      { kind: "open", payload: new Uint8Array(), seq: 0, tunnel: tunnel.id },
    ]);
    await ends.opened.promise;
  } finally {
    clearTimeout(timer);
  }
};

/** Refused at once while the bridge isn't online, so no read waits for a connect to time out. */
export const assertBridgeOnline = async (route: BridgeRoute | null) => {
  const refusal = route === null ? null : await route.refusal();

  if (refusal !== null) {
    throw connectionError("bridge_offline", refusal);
  }
};

const openTunnel = async (route: BridgeRoute) => {
  await assertBridgeOnline(route);

  const tunnel: Tunnel = {
    awaitingSince: null,
    closed: false,
    id: randomUUID(),
    readyState: "opening",
    sent: 1,
  };

  const wakeup = await listenFor(tunnelChannel(tunnel.id));

  const incoming =
    Promise.withResolvers<ReadableStreamDefaultController<Uint8Array<ArrayBuffer>>>();

  const readable = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start: (controller) => incoming.resolve(controller),
  });

  const writable = new WritableStream<Uint8Array<ArrayBuffer>>({
    abort: async () => await close(route, tunnel),
    close: async () => await close(route, tunnel),
    write: async (chunk) => await send(route, tunnel, chunk),
  });

  const socket = Duplex.fromWeb({ readable, writable });
  Object.defineProperty(socket, "readyState", { get: () => tunnel.readyState });

  socket.once("close", () => {
    tunnel.readyState = "closed";
    void wakeup.close();
  });

  const ends: Ends = {
    incoming: await incoming.promise,
    opened: Promise.withResolvers<undefined>(),
    socket,
  };

  ends.opened.promise.catch(() => null);
  void pump(route, tunnel, ends, wakeup);
  await awaitOpen(route, tunnel, ends);

  return socket;
};

/**
 * One Postgres connection through a bridge, as a socket postgres.js (and TLS over it) reads and
 * writes: each write goes out as frames once they commit, and frames back are taken as they're
 * notified. It resolves once the bridge's computer has connected to its target. One that couldn't
 * open still resolves, to a socket that fails as a refused TCP connect does: postgres.js fails
 * what waits for a connection only when its socket errors and closes, never when making it throws.
 */
export const openBridgeSocket = async (route: BridgeRoute) => {
  try {
    return await openTunnel(route);
  } catch (error) {
    const failed = new Duplex({ read: () => null, write: () => null });
    setImmediate(() => failed.destroy(error instanceof Error ? error : connectionError("unknown")));

    return failed;
  }
};
