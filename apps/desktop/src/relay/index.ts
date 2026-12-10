import { runRelay } from "@repo/bridge/relay";

import { lineSchema } from "./protocol.ts";
import type { RelayMethod } from "./protocol.ts";
import { createPeer } from "./rpc.ts";
import { serveRelay } from "./serve.ts";

const port = process.parentPort;

const peer = createPeer<RelayMethod>({
  failed: (method, reason) => {
    console.error(`[relay] ${method} failed: ${reason}`);
  },
  stray: (line) => {
    console.error(`[relay] an unreadable message from the app: ${line}`);
  },
  write: (line) => {
    port.postMessage(line);
  },
});

port.on("message", ({ data }) => {
  const line = lineSchema.safeParse(data);

  if (line.success) {
    peer.receive(line.data);
  }
});

serveRelay(peer, runRelay, (line) => {
  console.info(`[bridge] ${line}`);
});
