import { runRelay } from "@repo/bridge/relay";
import type { Frame } from "@repo/contract/bridge/bridge-frames";
import { encodeFrames, frameReader } from "@repo/contract/bridge/bridge-frames";
import type { LoginKey } from "@repo/contract/bridge/bridge-protocol";
import {
  BRIDGE_PROTOCOL,
  BRIDGE_PROTOCOL_HEADER,
  remoteLoginSchema,
} from "@repo/contract/bridge/bridge-protocol";

import { fromTestClient } from "../testing/test-client.ts";
import { serveCopy, serveFrames, servePoll, serveStop } from "./bridge-endpoints.ts";

const APP = "http://bridge.test";

/** A bridge's call, as today's protocol makes it; `protocol` null makes it as an old bridge does. */
export const bridgeRequest = (
  token: string,
  path: string,
  init: RequestInit = {},
  protocol: number | null = BRIDGE_PROTOCOL,
) => {
  const headers = fromTestClient(init.headers);
  headers.set("authorization", `Bearer ${token}`);

  if (protocol !== null) {
    headers.set(BRIDGE_PROTOCOL_HEADER, String(protocol));
  }

  return new Request(`${APP}/api/bridge/${path}`, { ...init, headers });
};

export const postFrames = async (token: string, frames: readonly Frame[]) =>
  await serveFrames(bridgeRequest(token, "frames", { body: encodeFrames(frames), method: "POST" }));

const refusedBy = async (response: Response) =>
  new Error(`${response.status}: ${await response.text()}`);

const keyOf = (login: LoginKey) => `${login.user}@${login.host}:${login.port}/${login.database}`;

/** A computer's passwords, as its vault keeps them, by login. */
export const memoryVault = (kept: readonly (readonly [LoginKey, string])[] = []) => {
  const passwords = new Map(kept.map(([login, password]) => [keyOf(login), password]));

  return {
    keep: async (login: LoginKey, password: string) => {
      passwords.set(keyOf(login), password);

      await Promise.resolve();
    },
    kept: () => [...passwords.values()],
    lookup: async (login: LoginKey) => await Promise.resolve(passwords.get(keyOf(login)) ?? null),
  };
};

/**
 * The bridge's computer: the CLI's own relay, through the same endpoints it calls, its passwords
 * in `vault`. `counts.posts` is the round trips it answered; `stop` ends it as Ctrl-C does.
 * Resolves once the server counts it online: a connect before then is refused as offline.
 */
export const startPump = async (token: string, vault: ReturnType<typeof memoryVault>) => {
  const stopping = new AbortController();
  const online = Promise.withResolvers<undefined>();
  const counts = { polls: 0, posts: 0 };
  const lines: string[] = [];

  const running = runRelay(
    {
      bridge: { id: "pump", name: "Pump" },
      bypass: null,
      token,
      url: APP,
      workspace: { name: "Test", slug: "test" },
    },
    (line) => {
      lines.push(line);
    },
    stopping.signal,
    {
      allowPrivateRemote: true,
      passwords: vault,
      transport: {
        poll: async (signal, receive, reached) => {
          counts.polls += 1;

          const response = await servePoll(
            bridgeRequest(token, "poll", { method: "POST", signal }),
          );

          if (!response.ok || response.body === null) {
            throw await refusedBy(response);
          }

          reached();
          online.resolve(undefined);
          const read = frameReader();
          const chunks: AsyncIterable<Uint8Array> = response.body;

          try {
            for await (const chunk of chunks) {
              receive(read(chunk));
            }
          } catch (error) {
            if (!signal.aborted) {
              throw error;
            }
          }
        },
        post: async (frames) => {
          counts.posts += 1;
          const response = await postFrames(token, frames);

          if (!response.ok) {
            throw await refusedBy(response);
          }
        },
        report: async (sent) => {
          const response = await serveCopy(
            bridgeRequest(token, "copy", { body: JSON.stringify(sent), method: "POST" }),
          );

          if (!response.ok) {
            throw await refusedBy(response);
          }

          return sent.kind === "login" ? remoteLoginSchema.parse(await response.json()) : null;
        },
        stop: async () => {
          await serveStop(bridgeRequest(token, "stop", { method: "POST" }));
        },
      },
    },
  );

  await Promise.race([
    online.promise,
    running.then(() => {
      throw new Error("The relay stopped before the server counted it online.");
    }),
  ]);

  return {
    counts,
    lines,
    stop: async () => {
      stopping.abort();
      await running.catch(() => null);
    },
  };
};
