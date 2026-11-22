import type { Frame } from "@repo/contract/bridge/bridge-frames";
import { encodeFrames, frameReader } from "@repo/contract/bridge/bridge-frames";
import type { BridgedLogin } from "@repo/contract/bridge/bridge-protocol";
import {
  BRIDGE_PROTOCOL,
  BRIDGE_PROTOCOL_HEADER,
  remoteLoginSchema,
} from "@repo/contract/bridge/bridge-protocol";
import { runRelay } from "@repo/bridge/relay";

import { serveCopy, serveFrames, servePoll, serveStop } from "./bridge-endpoints";

const APP = "http://bridge.test";

/** A bridge's call, as today's protocol makes it; `protocol` null makes it as an old bridge does. */
export const bridgeRequest = (
  token: string,
  path: string,
  init: RequestInit = {},
  protocol: number | null = BRIDGE_PROTOCOL,
) => {
  const headers = new Headers(init.headers);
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

/**
 * The bridge's computer: the CLI's own relay, through the same endpoints it calls, its passwords
 * from `passwordFor`. `counts.posts` is the round trips it answered; `stop` ends it as Ctrl-C does.
 */
export const startPump = (
  token: string,
  target: { host: string; port: number },
  passwordFor: (login: BridgedLogin) => string | null,
) => {
  const stopping = new AbortController();
  const counts = { polls: 0, posts: 0 };
  const lines: string[] = [];

  const running = runRelay(
    {
      bridge: { id: "pump", name: "Pump", target },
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
      passwordFor: (login) => Promise.resolve(passwordFor(login)),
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
          const read = frameReader();

          try {
            for await (const chunk of response.body) {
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

  return {
    counts,
    lines,
    stop: async () => {
      stopping.abort();
      await running.catch(() => null);
    },
  };
};
