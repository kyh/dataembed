import { setTimeout as sleep } from "node:timers/promises";

import type { Frame } from "@repo/contract/bridge/bridge-frames";
import { MAX_BODY_BYTES } from "@repo/contract/bridge/bridge-frames";
import type { CopyJob, CopyReport, RemoteLogin } from "@repo/contract/bridge/bridge-protocol";
import { pollWhile } from "@repo/contract/poll-while";
import { runInOrder } from "@repo/contract/run-in-order";

import { BridgeRefusedError, poll, post, report, stop } from "./client.ts";
import type { Pairing } from "./config.ts";
import { startCopy } from "./copy-job.ts";
import type { PasswordVault } from "./passwords.ts";
import { fileVault } from "./passwords.ts";
import { createSessions } from "./sessions.ts";

const SWEEP_MS = 30_000;
const MAX_BACKOFF_S = 30;

export type RelayLog = (line: string) => void;

/** What the relay is doing, for a host that shows it: the Mac app's Settings. */
export type RelayStatus =
  | { kind: "running"; tunnels: number }
  | { kind: "reconnecting"; message: string };

const FINAL_STATUSES = new Set([401, 403, 426]);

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
    poll: async (signal, receive, reached) => {
      await poll(pairing, signal, receive, reached);
    },
    post: async (frames) => {
      await post(pairing, frames);
    },
    report: async (sent, signal) => await report(pairing, sent, signal),
    stop: async () => {
      await stop(pairing);
    },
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
  /** Told each time the server answers a poll, and each time it can't be reached. */
  onStatus?: (status: RelayStatus) => void;
  passwords?: PasswordVault;
  transport?: Transport;
}

/**
 * Runs every transaction the server sends through `pairing`, each on a connection to the source's
 * host and port as this computer reaches them, keeps the passwords it hands over, and runs every
 * copy, until `signal` aborts.
 */
export const runRelay = async (
  pairing: Pairing,
  log: RelayLog,
  signal: AbortSignal,
  options: RelayOptions = {},
) => {
  const transport = options.transport ?? httpsTransport(pairing);
  const passwords = options.passwords ?? fileVault();

  const copies = new Set<{ controller: AbortController; running: Promise<void> }>();

  const copy = async (job: CopyJob) => {
    const controller = new AbortController();

    const started = startCopy(
      {
        allowPrivateRemote: options.allowPrivateRemote ?? false,
        log,
        passwords,
        report: transport.report,
      },
      job,
      AbortSignal.any([signal, controller.signal]),
    );

    const owned = { controller, running: started.running };
    copies.add(owned);
    void started.running.finally(() => {
      copies.delete(owned);
    });

    return await started.accepted;
  };

  const stopCopies = async () => {
    if (copies.size === 0) {
      return;
    }

    const running = [...copies];

    for (const owned of running) {
      owned.controller.abort();
    }

    await Promise.all(
      running.map(async (owned) => {
        await owned.running;
      }),
    );
    await stopCopies();
  };

  const sessions = createSessions({
    copy,
    log,
    passwords,
    post: async (frames) => {
      await runInOrder(inBodies(frames), async (body) => {
        await transport.post(body);
      });
    },
  });

  const reach = { failures: 0, tunnels: 0 };

  const showRunning = () => {
    reach.tunnels = sessions.open();
    options.onStatus?.({ kind: "running", tunnels: reach.tunnels });
  };

  const showIfMoved = () => {
    if (reach.failures === 0 && sessions.open() !== reach.tunnels) {
      showRunning();
    }
  };

  const onReached = () => {
    if (reach.failures > 0) {
      log("reached the server again");
    }

    reach.failures = 0;
    showRunning();
  };

  const onFrames = (frames: readonly Frame[]) => {
    for (const frame of frames) {
      sessions.route(frame);
    }

    showIfMoved();
  };

  const sweep = setInterval(() => {
    sessions.sweep();
    showIfMoved();
  }, SWEEP_MS);

  const failures = pollWhile(
    () => !signal.aborted,
    async () => {
      try {
        await transport.poll(signal, onFrames, onReached);

        return null;
      } catch (error) {
        return { error };
      }
    },
  );

  try {
    for await (const failure of failures) {
      if (failure !== null) {
        const { error } = failure;

        if (signal.aborted) {
          break;
        }

        if (error instanceof BridgeRefusedError && FINAL_STATUSES.has(error.status)) {
          throw error;
        }

        reach.failures += 1;
        const wait = Math.min(MAX_BACKOFF_S, 2 ** Math.min(reach.failures, 5));
        const message = error instanceof Error ? error.message : String(error);
        log(`can't reach ${pairing.url} (${message}); trying again in ${wait}s`);
        options.onStatus?.({
          kind: "reconnecting",
          message: `${message}; trying again in ${wait}s`,
        });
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
