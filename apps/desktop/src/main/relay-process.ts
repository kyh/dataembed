import { setTimeout as delay } from "node:timers/promises";

import type { Pairing } from "@repo/bridge/config";
import type { PasswordVault } from "@repo/bridge/passwords";
import type { RelayStatus } from "@repo/bridge/relay";
import { utilityProcess } from "electron";

import {
  keepSchema,
  lineSchema,
  lookupSchema,
  nothingSchema,
  RELAY_METHODS,
  relayStatusSchema,
} from "../relay/protocol.ts";
import type { RelayMethod } from "../relay/protocol.ts";
import { createPeer } from "../relay/rpc.ts";

const STOP_WAIT_MS = 4000;
const CRASHED = "The bridge stopped unexpectedly: quit and reopen the app.";

interface RelayHooks {
  onStatus: (status: RelayStatus) => void;
  passwords: PasswordVault;
}

export type RunRelay = (pairing: Pairing, signal: AbortSignal, hooks: RelayHooks) => Promise<void>;

/**
 * Relays a pairing in its own utility process (`src/relay`), so a hung database driver or a crash
 * there never stops the window. The passwords stay here, sealed: the relay asks for each one.
 */
export const relayInUtilityProcess = (entry: string) =>
  (async (pairing, signal, hooks) => {
    if (signal.aborted) {
      return;
    }

    const child = utilityProcess.fork(entry, [], { serviceName: "Dataembed bridge" });
    const ready = Promise.withResolvers<null>();

    const peer = createPeer<RelayMethod>({
      failed: (method, reason) => {
        console.error(`[desktop] the relay's ${method} failed: ${reason}`);
      },
      stray: (line) => {
        console.error(`[desktop] an unreadable message from the relay: ${line}`);
      },
      write: (line) => {
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a utility process has no origin
        child.postMessage(line);
      },
    });

    peer.handle(RELAY_METHODS.keep, keepSchema, async ({ login, password }) => {
      await hooks.passwords.keep(login, password);

      return null;
    });
    peer.handle(
      RELAY_METHODS.lookup,
      lookupSchema,
      async ({ login }) => await hooks.passwords.lookup(login),
    );
    peer.on(RELAY_METHODS.status, relayStatusSchema, hooks.onStatus);
    peer.on(RELAY_METHODS.ready, nothingSchema, () => {
      ready.resolve(null);
    });

    child.on("message", (data) => {
      const line = lineSchema.safeParse(data);

      if (line.success) {
        peer.receive(line.data);
      }
    });
    child.once("exit", () => {
      peer.close(CRASHED);
      ready.reject(new Error(CRASHED));
    });

    const stop = async () => {
      await Promise.race([
        peer.request(RELAY_METHODS.stop, null, nothingSchema).catch(() => null),
        delay(STOP_WAIT_MS),
      ]);
      child.kill();
    };

    signal.addEventListener(
      "abort",
      () => {
        void stop();
      },
      { once: true },
    );

    try {
      await ready.promise;

      if (!signal.aborted) {
        await peer.request(RELAY_METHODS.relay, pairing, nothingSchema);
      }
    } finally {
      child.kill();
    }
  }) satisfies RunRelay;
