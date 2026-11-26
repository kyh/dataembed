import { randomUUID } from "node:crypto";

import type { CloseReason, Frame } from "@repo/contract/bridge/bridge-frames";
import {
  closeFrame,
  closeReasonOf,
  dataFrames,
  frameOrder,
} from "@repo/contract/bridge/bridge-frames";
import type {
  BridgeMessage,
  ServerError,
  ServerMessage,
} from "@repo/contract/bridge/bridge-protocol";
import {
  bridgeMessageSchema,
  encodeMessage,
  messageReader,
  NEEDS_SECRETS,
} from "@repo/contract/bridge/bridge-protocol";
import type { ConnectionErrorKind } from "@repo/contract/data-source/data-source-schema";
import postgres from "postgres";

import { connectionError, DataSourceError, passwordAsked } from "../postgres/errors";
import type { RelayBridge } from "./relay";
import { sendFrames, takeFrames, tunnelChannel } from "./relay";
import type { Wakeup } from "./relay-listener";
import { listenFor } from "./relay-listener";

/** How a local source reaches its database: through the bridge on the computer that serves it. */
export interface BridgeRoute {
  bridge: RelayBridge;
  /** The computer's name, as its bridge is named: “Kim's MacBook”. */
  computer: string;
  /** Null while it is online; read again whenever the bridge goes quiet. */
  refusal: () => Promise<string | null>;
  /** The source it serves, as refusals name it: “Warehouse”. */
  source: string;
  /** Null for details not saved yet. */
  sourceId: string | null;
  /** Where its database is, as the computer reaches it. */
  target: { host: string; port: number };
}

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

const KINDS_BY_CODE = new Map<string, ConnectionErrorKind>([
  ["BLOCKED", "blocked_host"],
  ["ETIMEDOUT", "timeout"],
  [NEEDS_SECRETS, "needs_password"],
  ["STOPPED", "bridge_offline"],
  ["TLS", "tls"],
]);

const kindOfClose = (code: string) =>
  UNREACHABLE_CODES.has(code) ? "unreachable" : (KINDS_BY_CODE.get(code) ?? "unknown");

const placeOf = (route: BridgeRoute) => `${route.source} is on ${route.computer}`;

const closeError = (route: BridgeRoute, reason: CloseReason | null) => {
  if (reason === null) {
    return connectionError("unreachable", `${placeOf(route)}, whose bridge closed the connection.`);
  }

  const kind = kindOfClose(reason.code);
  const where = `${route.target.host}:${route.target.port}`;

  switch (kind) {
    case "needs_password": {
      return passwordAsked(
        `${placeOf(route)}, which has no password for ${where}: enter it, and it's kept on ${route.computer} alone.`,
        route.sourceId,
      );
    }

    case "bridge_offline": {
      return connectionError(kind, `${placeOf(route)}, which is offline: its bridge stopped.`);
    }

    case "unreachable":
    case "timeout": {
      return connectionError(
        kind,
        `${placeOf(route)}, whose bridge couldn't reach ${where} there (${reason.code}). Check that the database, or the VPN or tunnel it is reached through, is running there.`,
      );
    }

    default: {
      return connectionError(kind, `${placeOf(route)}, whose bridge refused: ${reason.message}`);
    }
  }
};

/** Postgres's own error, as the bridge read it: every refusal maps as a direct connection's does. */
export const serverErrorOf = (fields: ServerError) => {
  const error: unknown = Reflect.construct(postgres.PostgresError, [fields]);

  return error instanceof postgres.PostgresError ? error : new Error(fields.message);
};

/** One tunnel, one connection on the bridge's computer: messages out, its answers back in turn. */
export interface BridgeSession {
  /** Ends it: the bridge rolls back whatever it left open and gives the connection back. */
  close: () => Promise<void>;
  /**
   * Sends `messages` in one post; resolves to the bridge's answer to the last, or rejects as the
   * tunnel fails. The others are ones it answers only when they fail (a `begin`).
   */
  request: (messages: readonly ServerMessage[]) => Promise<BridgeMessage>;
  /** A message the bridge answers with nothing (a cancel). */
  tell: (message: ServerMessage) => Promise<void>;
}

const assertBridgeOnline = async (route: BridgeRoute) => {
  const refusal = await route.refusal();

  if (refusal !== null) {
    throw connectionError("bridge_offline", refusal);
  }
};

interface TunnelState {
  awaitingSince: number | null;
  closed: boolean;
  failure: Error | null;
  posting: Promise<unknown>;
  sent: number;
  wakeup: Promise<Wakeup> | null;
}

const unreadable = (route: BridgeRoute, cause: Error | null) =>
  cause instanceof DataSourceError
    ? cause
    : connectionError(
        "unreachable",
        `${placeOf(route)}, whose bridge sent what this server can't read.`,
        cause ?? undefined,
      );

/**
 * A tunnel to the bridge, opened by the first message it sends: the open frame and that message
 * go in one post, so a read is one round trip to the bridge's computer.
 */
export const openBridgeSession = async (route: BridgeRoute) => {
  await assertBridgeOnline(route);

  const id = randomUUID();
  const waiting: PromiseWithResolvers<BridgeMessage>[] = [];
  const read = messageReader();
  const order = frameOrder();

  const state: TunnelState = {
    awaitingSince: null,
    closed: false,
    failure: null,
    posting: Promise.resolve(),
    sent: 1,
    wakeup: null,
  };

  let pumping: Promise<void> = Promise.resolve();

  const fail = (error: Error) => {
    state.closed = true;
    state.failure ??= error;

    for (const reply of waiting.splice(0)) {
      reply.reject(state.failure);
    }
  };

  const receive = (frame: Frame) => {
    if (frame.kind === "close") {
      fail(closeError(route, closeReasonOf(frame)));

      return;
    }

    if (frame.kind !== "data") {
      return;
    }

    for (const message of read(frame.payload).map((raw) => bridgeMessageSchema.parse(raw))) {
      const [first] = waiting.splice(0, 1);
      state.awaitingSince = waiting.length === 0 ? null : Date.now();
      first?.resolve(message);
    }
  };

  const quietRefusal = async () => {
    if (state.awaitingSince === null || Date.now() - state.awaitingSince < QUIET_CHECK_MS) {
      return null;
    }

    state.awaitingSince = Date.now();

    return await route.refusal();
  };

  const pump = async (wakeup: Wakeup) => {
    try {
      while (!state.closed) {
        // oxlint-disable-next-line no-await-in-loop -- a stream is read in order, one frame at a time
        const frames = await takeFrames(route.bridge, "to_server", id);

        for (const frame of frames.flatMap(order)) {
          receive(frame);
        }

        // oxlint-disable-next-line no-await-in-loop -- each step depends on the one before
        const refusal = frames.length === 0 && !state.closed ? await quietRefusal() : null;

        if (refusal !== null) {
          fail(connectionError("bridge_offline", refusal));
        } else if (frames.length === 0 && !state.closed) {
          // oxlint-disable-next-line no-await-in-loop -- each step depends on the one before
          await wakeup.next(QUIET_CHECK_MS);
        }
      }
    } catch (error) {
      fail(unreadable(route, error instanceof Error ? error : null));
    } finally {
      await wakeup.close();
    }
  };

  const send = async (messages: readonly ServerMessage[]) => {
    if (state.closed) {
      throw state.failure ?? connectionError("unreachable");
    }

    const frames: Frame[] = messages.flatMap((message) => {
      const encoded = dataFrames(id, state.sent, encodeMessage(message));
      state.sent += encoded.length;

      return encoded;
    });

    if (state.wakeup === null) {
      frames.unshift({ kind: "open", payload: new Uint8Array(), seq: 0, tunnel: id });
      const listening = listenFor(tunnelChannel(id));
      state.wakeup = listening;
      pumping = (async () => {
        const wakeup = await listening.catch(() => null);

        if (wakeup !== null) {
          await pump(wakeup);
        }
      })();
    }

    const listening = state.wakeup;
    const previous = state.posting;

    const posted = (async () => {
      await previous;
      await listening;
      await sendFrames(route.bridge, "to_bridge", frames);
    })();

    state.posting = posted.catch(() => null);
    await posted;
  };

  return {
    close: async () => {
      if (state.closed) {
        return;
      }

      const listening = state.wakeup;
      const seq = state.sent;
      state.sent += 1;
      fail(connectionError("unreachable", `${placeOf(route)}: the connection was closed.`));

      if (listening !== null) {
        await state.posting;
        await sendFrames(route.bridge, "to_bridge", [closeFrame(id, seq)]).catch(() => null);
        const wakeup = await listening.catch(() => null);
        await wakeup?.close();
        await pumping;
      }
    },
    request: async (messages) => {
      const reply = Promise.withResolvers<BridgeMessage>();
      waiting.push(reply);
      state.awaitingSince ??= Date.now();

      try {
        await send(messages);
      } catch (error) {
        waiting.splice(waiting.indexOf(reply), 1);
        throw error;
      }

      return await reply.promise;
    },
    tell: (message) => send([message]),
  } satisfies BridgeSession;
};
