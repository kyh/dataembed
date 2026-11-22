import { once } from "node:events";
import net from "node:net";

import type { Frame } from "@repo/contract/bridge/bridge-frames";
import {
  abortFrame,
  closeFrame,
  dataFrames,
  encodeFrames,
  frameOrder,
  frameReader,
} from "@repo/contract/bridge/bridge-frames";

import { serveFrames, servePoll, serveStop } from "./bridge-endpoints";

const APP = "http://bridge.test";

const authorized = (token: string, init: RequestInit = {}) => ({
  ...init,
  headers: { ...init.headers, authorization: `Bearer ${token}` },
});

export const postFrames = async (token: string, frames: readonly Frame[]) =>
  await serveFrames(
    new Request(
      `${APP}/api/bridge/frames`,
      authorized(token, { body: encodeFrames(frames), method: "POST" }),
    ),
  );

interface PumpTunnel {
  next: number;
  order: ReturnType<typeof frameOrder>;
  posting: Promise<void>;
  socket: net.Socket | null;
}

/**
 * The bridge's computer, through the same endpoints the CLI calls: relays every tunnel the server
 * opens to `target`, counting the round trips, until `stop`, which aborts each tunnel and says
 * the bridge is offline at once, as the CLI does.
 */
export const startPump = (token: string, target: { host: string; port: number }) => {
  const stopping = new AbortController();
  const tunnels = new Map<string, PumpTunnel>();
  const counts = { opened: 0, polls: 0, posts: 0 };

  const send = (id: string, tunnel: PumpTunnel, frames: (next: number) => Frame[]) => {
    const built = frames(tunnel.next);
    tunnel.next += built.length;
    counts.posts += 1;
    const previous = tunnel.posting;

    tunnel.posting = (async () => {
      await previous;
      await postFrames(token, built);
    })();

    return id;
  };

  const open = async (id: string, tunnel: PumpTunnel) => {
    const socket = net.connect(target);
    tunnel.socket = socket;
    socket.on("data", (chunk: Buffer) => send(id, tunnel, (next) => dataFrames(id, next, chunk)));
    socket.on("error", () => null);
    socket.on("close", () => {
      send(id, tunnel, (next) => [closeFrame(id, next)]);
      tunnels.delete(id);
    });
    await once(socket, "connect");
    counts.opened += 1;
    send(id, tunnel, (next) => [
      { kind: "open", payload: new Uint8Array(), seq: next, tunnel: id },
    ]);
  };

  const receive = (frame: Frame) => {
    let tunnel = tunnels.get(frame.tunnel);

    if (tunnel === undefined) {
      tunnel = { next: 0, order: frameOrder(), posting: Promise.resolve(), socket: null };
      tunnels.set(frame.tunnel, tunnel);
    }

    for (const ready of tunnel.order(frame)) {
      if (ready.kind === "open") {
        void open(ready.tunnel, tunnel);
      } else if (ready.kind === "data") {
        tunnel.socket?.write(ready.payload);
      } else {
        tunnel.socket?.end();
      }
    }
  };

  const loop = async () => {
    while (!stopping.signal.aborted) {
      const response = await servePoll(
        new Request(
          `${APP}/api/bridge/poll`,
          authorized(token, { method: "POST", signal: stopping.signal }),
        ),
      );

      counts.polls += 1;

      if (response.body === null || !response.ok) {
        return;
      }

      const read = frameReader();

      try {
        for await (const chunk of response.body) {
          for (const frame of read(chunk)) {
            receive(frame);
          }
        }
      } catch {
        return;
      }
    }
  };

  const running = loop();

  return {
    counts,
    stop: async () => {
      stopping.abort();
      await running.catch(() => null);
      const left = [...tunnels.keys()];

      for (const tunnel of tunnels.values()) {
        tunnel.socket?.destroy();
      }

      await postFrames(
        token,
        left.map((id) => abortFrame(id, { code: "STOPPED", message: "The bridge stopped." })),
      );
      await serveStop(new Request(`${APP}/api/bridge/stop`, authorized(token, { method: "POST" })));
    },
  };
};
