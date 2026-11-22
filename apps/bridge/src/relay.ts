import { setTimeout as sleep } from "node:timers/promises";

import type { Frame } from "@repo/contract/bridge/bridge-frames";
import { MAX_BODY_BYTES } from "@repo/contract/bridge/bridge-frames";
import type { CopyJob, CopyReport, RemoteLogin } from "@repo/contract/bridge/bridge-protocol";

import type { Pairing } from "./config";
import { BridgeRefusedError, poll, post, report, stop } from "./client";
import { startCopy } from "./copy-job";
import { passwordLookup } from "./passwords";
import type { PasswordLookup } from "./sessions";
import { createSessions } from "./sessions";

const SWEEP_MS = 30_000;
const MAX_BACKOFF_S = 30;

export type RelayLog = (line: string) => void;

/** How the relay reaches the server: the CLI's HTTPS calls, or a test's calls of the endpoints. */
export interface Transport {
  poll: (
    signal: AbortSignal,
    receive: (frames: Frame[]) => void,
    reached: () => void,
  ) => Promise<void>;
  post: (frames: readonly Frame[]) => Promise<void>;
  /** `signal` ends a report a stop made pointless (a login); a copy's last report has none. */
  report: (sent: CopyReport, signal?: AbortSignal) => Promise<RemoteLogin | null>;
  stop: () => Promise<void>;
}

const httpsTransport = (pairing: Pairing) =>
  ({
    poll: (signal, receive, reached) => poll(pairing, signal, receive, reached),
    post: (frames) => post(pairing, frames),
    report: (sent, signal) => report(pairing, sent, signal),
    stop: () => stop(pairing),
  }) satisfies Transport;

const inBodies = (frames: readonly Frame[]) => {
  const bodies: Frame[][] = [[]];
  let size = 0;

  for (const frame of frames) {
    if (size + frame.payload.length > MAX_BODY_BYTES / 2 && (bodies.at(-1)?.length ?? 0) > 0) {
      bodies.push([]);
      size = 0;
    }

    bodies.at(-1)?.push(frame);
    size += frame.payload.length;
  }

  return bodies.filter((body) => body.length > 0);
};

export interface RelayOptions {
  allowPrivateRemote?: boolean;
  passwordFor?: PasswordLookup;
  transport?: Transport;
}

/**
 * Runs every transaction the server sends through `pairing`, on connections to the pairing's
 * target and nowhere else, and every copy it hands over, until `signal` aborts.
 */
export const runRelay = async (
  pairing: Pairing,
  log: RelayLog,
  signal: AbortSignal,
  options: RelayOptions = {},
) => {
  const { target } = pairing.bridge;
  const transport = options.transport ?? httpsTransport(pairing);
  const passwordFor = options.passwordFor ?? passwordLookup(target);

  const copies = new Set<{ controller: AbortController; running: Promise<void> }>();

  const copy = async (job: CopyJob) => {
    const controller = new AbortController();

    const started = startCopy(
      {
        allowPrivateRemote: options.allowPrivateRemote ?? false,
        log,
        passwordFor,
        report: transport.report,
        target,
      },
      job,
      AbortSignal.any([signal, controller.signal]),
    );

    const owned = { controller, running: started.running };
    copies.add(owned);
    void started.running.finally(() => copies.delete(owned));

    return await started.accepted;
  };

  const stopCopies = async () => {
    while (copies.size > 0) {
      const running = [...copies];

      for (const owned of running) {
        owned.controller.abort();
      }

      await Promise.all(running.map((owned) => owned.running));
    }
  };

  const sessions = createSessions({
    copy,
    log,
    passwordFor,
    post: async (frames) => {
      for (const body of inBodies(frames)) {
        await transport.post(body);
      }
    },
    target,
  });

  const sweep = setInterval(sessions.sweep, SWEEP_MS);
  const reach = { failures: 0 };

  const onReached = () => {
    if (reach.failures > 0) {
      log("reached the server again");
    }

    reach.failures = 0;
  };

  const onFrames = (frames: readonly Frame[]) => {
    for (const frame of frames) {
      sessions.route(frame);
    }
  };

  try {
    while (!signal.aborted) {
      try {
        await transport.poll(signal, onFrames, onReached);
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
    await stopCopies();
    await sessions.stop();
    await transport.stop().catch(() => null);
  }
};
