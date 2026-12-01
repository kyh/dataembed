import { setTimeout as sleep } from "node:timers/promises";

import postgres from "postgres";

import { env } from "../env.ts";

let client: postgres.Sql | null = null;

const ignore = () => null;

const listener = () => {
  client ??= postgres(env.POSTGRES_URL_NON_POOLING ?? env.POSTGRES_URL ?? "", {
    idle_timeout: 0,
    connection: { client_min_messages: "error" },
    max: 1,
    prepare: false,
  });

  return client;
};

export interface Wakeup {
  close: () => Promise<void>;
  /** Resolves at the next notification since the last call, or after `ms` without one. */
  next: (ms: number) => Promise<void>;
}

/**
 * Listening already when it resolves, so nothing notified after it is missed. LISTEN needs a
 * session of its own, which a transaction pooler can't hold, so it takes the direct URL when there
 * is one: one connection per server instance, for every channel it waits on.
 */
export const listenFor = async (channel: string) => {
  let pending = false;
  let waiting: AbortController | null = null;

  const listening = await listener().listen(channel, () => {
    if (waiting === null) {
      pending = true;
    } else {
      waiting.abort();
    }
  });

  return {
    close: async () => {
      waiting?.abort();
      await listening.unlisten().catch(ignore);
    },
    next: async (ms) => {
      if (pending) {
        pending = false;

        return;
      }

      const controller = new AbortController();
      waiting = controller;
      await sleep(ms, undefined, { signal: controller.signal }).catch(ignore);

      if (waiting === controller) {
        waiting = null;
      }
    },
  } satisfies Wakeup;
};

export const closeRelayListener = async () => {
  const open = client;
  client = null;
  await open?.end({ timeout: 1 });
};
