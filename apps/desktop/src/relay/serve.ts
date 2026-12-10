import { setTimeout as delay } from "node:timers/promises";

import { BridgeRefusedError } from "@repo/bridge/client";
import type { Pairing } from "@repo/bridge/config";
import { pairingSchema } from "@repo/bridge/config";
import type { PasswordVault } from "@repo/bridge/passwords";
import type { RelayLog, RelayOptions } from "@repo/bridge/relay";

import { nothingSchema, passwordSchema, RELAY_METHODS } from "./protocol.ts";
import type { RelayMethod } from "./protocol.ts";
import type { Peer } from "./rpc.ts";

const STOP_WAIT_MS = 3000;
const REVOKED = "This app's pairing was revoked: use this Mac again from Settings → Data sources.";
const OUTDATED = "This app's bridge is older than the server: update the app.";

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- a caught error is whatever was thrown
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** What a refusal while relaying tells the person: the pairing is gone, or the app is too old. */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- a caught error is whatever was thrown
export const refusalMessage = (error: unknown) => {
  if (!(error instanceof BridgeRefusedError)) {
    return messageOf(error);
  }

  return error.status === 426 ? error.message || OUTDATED : REVOKED;
};

type Relay = (
  pairing: Pairing,
  log: RelayLog,
  signal: AbortSignal,
  options: RelayOptions,
) => Promise<void>;

const askedVault = (peer: Peer<RelayMethod>) =>
  ({
    keep: async (login, password) => {
      await peer.request(RELAY_METHODS.keep, { login, password }, nothingSchema);
    },
    lookup: async (login) => await peer.request(RELAY_METHODS.lookup, { login }, passwordSchema),
  }) satisfies PasswordVault;

/**
 * The relay process's half: `relay.run` relays one pairing until `relay.stop` or a refusal, which
 * it answers worded for the person; each status goes back as `relay.status`.
 */
export const serveRelay = (peer: Peer<RelayMethod>, relay: Relay, log: RelayLog) => {
  let running: { controller: AbortController; done: Promise<unknown> } | null = null;

  const halt = async (current: typeof running) => {
    if (current === null) {
      return;
    }

    current.controller.abort();
    await Promise.race([current.done, delay(STOP_WAIT_MS)]);
  };

  const stop = async () => {
    const current = running;
    running = null;
    await halt(current);

    return null;
  };

  peer.handle(RELAY_METHODS.relay, pairingSchema, async (pairing) => {
    const previous = running;
    const controller = new AbortController();

    const done = (async () => {
      await halt(previous);

      if (controller.signal.aborted) {
        return;
      }

      await relay(pairing, log, controller.signal, {
        onStatus: (status) => {
          if (!controller.signal.aborted) {
            peer.notify(RELAY_METHODS.status, status);
          }
        },
        passwords: askedVault(peer),
      });
    })();

    running = { controller, done: done.catch(() => null) };

    try {
      await done;
    } catch (error) {
      throw new Error(refusalMessage(error), { cause: error });
    }

    return null;
  });
  peer.handle(RELAY_METHODS.stop, nothingSchema, stop);
  peer.notify(RELAY_METHODS.ready, null);
};
