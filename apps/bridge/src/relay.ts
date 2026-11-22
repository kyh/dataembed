import { once } from "node:events";
import net from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

import type { CloseReason, Frame } from "@repo/contract/bridge/bridge-frames";
import {
  abortFrame,
  closeFrame,
  closeReasonOf,
  dataFrames,
  frameOrder,
  MAX_BODY_BYTES,
} from "@repo/contract/bridge/bridge-frames";

import type { Pairing } from "./config";
import { BridgeRefusedError, poll, post, stop } from "./client";
import { resolveTarget, TargetRefusedError } from "./host-check";
import { z } from "zod";

const IDLE_TUNNEL_MS = 10 * 60_000;
const SWEEP_MS = 30_000;
const MAX_BACKOFF_S = 30;

type Outgoing =
  | { bytes: Buffer; kind: "data" }
  | { kind: "close"; reason: CloseReason | null }
  | { kind: "open" };

interface Tunnel {
  bytesIn: number;
  bytesOut: number;
  closed: boolean;
  early: Buffer[];
  id: string;
  lastActive: number;
  next: number;
  openedAt: number;
  order: ReturnType<typeof frameOrder>;
  outbox: Outgoing[];
  posting: boolean;
  socket: net.Socket | null;
  socketError: Error | null;
}

export type RelayLog = (line: string) => void;

const short = (tunnel: string) => tunnel.slice(0, 8);

const kilobytes = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;

const coded = z.object({ code: z.string() });

const codeOf = (error: Error) => coded.safeParse(error).data?.code ?? "ERROR";

const framesOf = (tunnel: Tunnel) => {
  const frames: Frame[] = [];
  let size = 0;

  while (tunnel.outbox.length > 0 && size < MAX_BODY_BYTES / 2) {
    const [item] = tunnel.outbox.splice(0, 1);

    if (item === undefined) {
      break;
    }

    if (item.kind === "data") {
      const data = dataFrames(tunnel.id, tunnel.next, item.bytes);
      tunnel.next += data.length;
      size += item.bytes.length;
      frames.push(...data);
    } else if (item.kind === "open") {
      frames.push({ kind: "open", payload: new Uint8Array(), seq: tunnel.next, tunnel: tunnel.id });
      tunnel.next += 1;
    } else {
      frames.push(closeFrame(tunnel.id, tunnel.next, item.reason));
      tunnel.next += 1;
    }
  }

  return frames;
};

/**
 * Relays every connection the server opens through `pairing` until `signal` aborts: each to the
 * pairing's target and nowhere else, whatever a frame says.
 */
export const runRelay = async (pairing: Pairing, log: RelayLog, signal: AbortSignal) => {
  const { target } = pairing.bridge;
  const where = `${target.host}:${target.port}`;
  const tunnels = new Map<string, Tunnel>();

  const forget = (tunnel: Tunnel) => {
    if (tunnels.get(tunnel.id) === tunnel && tunnel.closed && tunnel.outbox.length === 0) {
      tunnels.delete(tunnel.id);
      const seconds = ((Date.now() - tunnel.openedAt) / 1000).toFixed(1);
      log(
        `closed ${short(tunnel.id)} after ${seconds}s: ${kilobytes(tunnel.bytesIn)} from the server, ${kilobytes(tunnel.bytesOut)} back`,
      );
    }
  };

  const flush = async (tunnel: Tunnel) => {
    if (tunnel.posting) {
      return;
    }

    tunnel.posting = true;

    try {
      while (tunnel.outbox.length > 0) {
        await post(pairing, framesOf(tunnel));
      }
    } catch (error) {
      log(`lost ${short(tunnel.id)}: ${error instanceof Error ? error.message : String(error)}`);
      tunnel.closed = true;
      tunnel.outbox = [];
      tunnel.socket?.destroy();
    } finally {
      tunnel.posting = false;
      forget(tunnel);
    }
  };

  const send = (tunnel: Tunnel, item: Outgoing) => {
    tunnel.lastActive = Date.now();
    tunnel.outbox.push(item);
    void flush(tunnel);
  };

  const connect = async (tunnel: Tunnel) => {
    try {
      const address = await resolveTarget(target.host);
      const socket = net.connect({ host: address, port: target.port });
      tunnel.socket = socket;
      socket.setNoDelay(true);

      socket.on("data", (chunk: Buffer) => {
        tunnel.bytesOut += chunk.length;
        send(tunnel, { bytes: chunk, kind: "data" });
      });

      socket.on("error", (error) => {
        tunnel.socketError = error;
      });

      socket.on("close", () => {
        if (!tunnel.closed) {
          tunnel.closed = true;
          const error = tunnel.socketError;
          send(tunnel, {
            kind: "close",
            reason: error === null ? null : { code: codeOf(error), message: error.message },
          });
        }

        forget(tunnel);
      });

      await once(socket, "connect", { signal });

      for (const bytes of tunnel.early.splice(0)) {
        socket.write(bytes);
      }

      send(tunnel, { kind: "open" });
      log(`opened ${short(tunnel.id)} to ${where} (${address})`);
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));
      const code = failure instanceof TargetRefusedError ? failure.code : codeOf(failure);
      tunnel.closed = true;
      tunnel.socket?.destroy();
      send(tunnel, { kind: "close", reason: { code, message: failure.message } });
      log(`refused ${short(tunnel.id)} to ${where}: ${failure.message}`);
    }
  };

  const receive = (tunnel: Tunnel, frame: Frame) => {
    tunnel.lastActive = Date.now();

    switch (frame.kind) {
      case "open": {
        void connect(tunnel);
        break;
      }

      case "data": {
        tunnel.bytesIn += frame.payload.length;

        if (tunnel.socket === null) {
          tunnel.early.push(Buffer.from(frame.payload));
        } else if (!tunnel.closed) {
          tunnel.socket.write(frame.payload);
        }

        break;
      }

      case "close": {
        tunnel.closed = true;
        tunnel.socket?.end();
        const reason = closeReasonOf(frame);

        if (reason !== null) {
          log(`the server closed ${short(tunnel.id)}: ${reason.message}`);
        }

        forget(tunnel);
        break;
      }

      default: {
        frame.kind satisfies never;
      }
    }
  };

  const route = (frame: Frame) => {
    let tunnel = tunnels.get(frame.tunnel);

    if (tunnel === undefined) {
      if (frame.kind !== "open" || frame.seq !== 0) {
        if (frame.kind !== "close") {
          void post(pairing, [
            abortFrame(frame.tunnel, { code: "LOST", message: "The bridge restarted." }),
          ]).catch(() => null);
        }

        return;
      }

      tunnel = {
        bytesIn: 0,
        bytesOut: 0,
        closed: false,
        early: [],
        id: frame.tunnel,
        lastActive: Date.now(),
        next: 0,
        openedAt: Date.now(),
        order: frameOrder(),
        outbox: [],
        posting: false,
        socket: null,
        socketError: null,
      };
      tunnels.set(frame.tunnel, tunnel);
    }

    for (const ready of tunnel.order(frame)) {
      receive(tunnel, ready);
    }
  };

  const sweep = setInterval(() => {
    for (const tunnel of tunnels.values()) {
      if (Date.now() - tunnel.lastActive > IDLE_TUNNEL_MS && !tunnel.closed) {
        log(`closing ${short(tunnel.id)}: idle for 10 minutes`);
        tunnel.socket?.destroy();
      }
    }
  }, SWEEP_MS);

  const reach = { failures: 0 };

  const onReached = () => {
    if (reach.failures > 0) {
      log("reached the server again");
    }

    reach.failures = 0;
  };

  const onFrames = (frames: readonly Frame[]) => {
    for (const frame of frames) {
      route(frame);
    }
  };

  try {
    while (!signal.aborted) {
      try {
        await poll(pairing, signal, onFrames, onReached);
      } catch (error) {
        if (signal.aborted) {
          break;
        }

        if (error instanceof BridgeRefusedError && (error.status === 401 || error.status === 403)) {
          throw error;
        }

        reach.failures += 1;
        const wait = Math.min(MAX_BACKOFF_S, 2 ** Math.min(reach.failures, 5));
        const message = error instanceof Error ? error.message : String(error);
        log(`can't reach ${pairing.url} (${message}); trying again in ${wait}s`);
        await sleep(wait * 1000, undefined, { signal }).catch(() => null);
      }
    }
  } finally {
    clearInterval(sweep);
    const open = [...tunnels.values()];

    for (const tunnel of open) {
      tunnel.closed = true;
      tunnel.socket?.destroy();
    }

    await post(
      pairing,
      open.map((tunnel) =>
        abortFrame(tunnel.id, { code: "STOPPED", message: "The bridge stopped." }),
      ),
    ).catch(() => null);
    await stop(pairing).catch(() => null);
  }
};
