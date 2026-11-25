import { execFile } from "node:child_process";
import { hostname } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

import { BridgeRefusedError, claim, unpair } from "@repo/bridge/client";
import type { Pairing } from "@repo/bridge/config";
import { pairingSchema } from "@repo/bridge/config";
import { discover } from "@repo/bridge/discover";
import { runRelay } from "@repo/bridge/relay";
import type { RelayStatus } from "@repo/bridge/relay";
import type {
  DesktopBridgeState,
  DesktopDiscovered,
} from "@repo/contract/bridge/desktop-shell-schema";

import type { Sealer } from "./passwords";
import { sealedVault } from "./passwords";
import { readPrivate, removePrivate, writePrivate } from "./private-file";

const STOP_WAIT_MS = 3000;
const REVOKED = "This app's pairing was revoked: use this Mac again from Settings → Data sources.";
const BAD_CODE = "This code isn't valid or has expired: make a new one.";
const OUTDATED = "This app's bridge is older than the server: update the app.";

const run = promisify(execFile);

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

/** What a refused claim tells the person: the server's word on an old app, else a bad code. */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- a caught error is whatever was thrown
export const claimMessage = (error: unknown) => {
  if (!(error instanceof BridgeRefusedError)) {
    return messageOf(error);
  }

  if (error.status === 426) {
    return error.message || OUTDATED;
  }

  return error.status === 400 ? BAD_CODE : error.message || BAD_CODE;
};

/** The state a relay's status shows, for the pairing it relays. */
export const stateOf = (pairing: Pairing, status: RelayStatus) =>
  (status.kind === "running"
    ? {
        bridge: pairing.bridge.id,
        name: pairing.bridge.name,
        status: "running",
        tunnels: status.tunnels,
        workspace: pairing.workspace.name,
      }
    : {
        bridge: pairing.bridge.id,
        message: status.message,
        name: pairing.bridge.name,
        status: "reconnecting",
      }) satisfies DesktopBridgeState;

const computerName = async () => {
  const named = await run("scutil", ["--get", "ComputerName"])
    .then(({ stdout }) => stdout.trim())
    .catch(() => "");

  return named || hostname() || "This Mac";
};

const discoverDatabases = async () => {
  const [computer, { found }] = await Promise.all([computerName(), discover()]);
  const seen = new Set<string>();

  const listed = found.flatMap(({ password, ...rest }) => {
    const key = JSON.stringify([rest.host, rest.port, rest.database, rest.user]);

    if (seen.has(key)) {
      return [];
    }

    seen.add(key);

    return [{ ...rest, hasPassword: password !== null }];
  });

  return { computer, found: listed } satisfies DesktopDiscovered;
};

interface BridgeOptions {
  folder: string;
  publish: (state: DesktopBridgeState) => void;
  sealer: Sealer;
}

/**
 * The bridge in the Mac app: what `pnpm bridge` does, while the app is open. A page pairs it with a
 * code, claimed from the web app's own origin, and the pairing is kept in a file only this user
 * reads; the relay is the command-line bridge's, signing in with the passwords the server hands over.
 */
export const createBridge = ({ folder, publish, sealer }: BridgeOptions) => {
  const file = path.join(folder, "bridge.json");
  const vault = sealedVault(path.join(folder, "passwords"), sealer);
  let state: DesktopBridgeState = { status: "unpaired" };
  let running: { controller: AbortController; done: Promise<void> } | null = null;

  const show = (next: DesktopBridgeState) => {
    state = next;
    publish(next);

    return next;
  };

  const readPairing = async () => {
    try {
      const bytes = await readPrivate(file);

      return bytes === null ? null : pairingSchema.parse(JSON.parse(bytes.toString("utf-8")));
    } catch {
      return null;
    }
  };

  const halt = async () => {
    const current = running;
    running = null;

    if (current === null) {
      return;
    }

    current.controller.abort();
    await Promise.race([current.done, delay(STOP_WAIT_MS)]);
  };

  const start = async (pairing: Pairing) => {
    await halt();
    const controller = new AbortController();
    show(stateOf(pairing, { kind: "running", tunnels: 0 }));

    const done = (async () => {
      try {
        await runRelay(
          pairing,
          (line) => {
            console.info(`[bridge] ${line}`);
          },
          controller.signal,
          {
            onStatus: (status) => {
              if (!controller.signal.aborted) {
                show(stateOf(pairing, status));
              }
            },
            passwords: vault,
          },
        );
      } catch (error) {
        if (!controller.signal.aborted) {
          show({ bridge: pairing.bridge.id, message: refusalMessage(error), status: "error" });
        }
      }
    })();

    running = { controller, done };
  };

  const pair = async (origin: string, code: string) => {
    try {
      const pairing = await claim(origin, code, null);
      await writePrivate(file, JSON.stringify(pairing, null, 2));
      await start(pairing);

      return state;
    } catch (error) {
      const kept = await readPairing();

      return {
        bridge: kept?.bridge.id ?? null,
        message: claimMessage(error),
        status: "error",
      } satisfies DesktopBridgeState;
    }
  };

  const forget = async () => {
    await halt();
    const pairing = await readPairing();

    if (pairing !== null) {
      await unpair(pairing).catch(() => null);
    }

    await removePrivate(file);
    await vault.forget();

    return show({ status: "unpaired" });
  };

  const resume = async () => {
    const pairing = await readPairing();

    if (pairing !== null) {
      await start(pairing);
    }
  };

  let queue: Promise<unknown> = Promise.resolve();

  const inTurn =
    <A extends unknown[], T>(operation: (...args: A) => Promise<T>) =>
    async (...args: A) => {
      const turn = queue.then(async () => await operation(...args));
      queue = turn.catch(() => null);

      return await turn;
    };

  return {
    discover: discoverDatabases,
    forget: inTurn(forget),
    pair: inTurn(pair),
    resume: inTurn(resume),
    state: () => state,
    stop: inTurn(halt),
  };
};
