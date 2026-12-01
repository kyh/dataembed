import type { Frame } from "@repo/contract/bridge/bridge-frames";
import { encodeFrames, FRAME_CONTENT_TYPE, frameReader } from "@repo/contract/bridge/bridge-frames";
import type { CopyReport } from "@repo/contract/bridge/bridge-protocol";
import {
  BRIDGE_PROTOCOL,
  BRIDGE_PROTOCOL_HEADER,
  remoteLoginSchema,
} from "@repo/contract/bridge/bridge-protocol";
import {
  BRIDGE_POLL_HOLD_MS,
  bridgeClaimSchema,
  bridgeStandingSchema,
} from "@repo/contract/bridge/bridge-schema";
import { z } from "zod";

import type { Pairing } from "./config.ts";

const POLL_TIMEOUT_MS = BRIDGE_POLL_HOLD_MS + 20_000;
const CALL_TIMEOUT_MS = 20_000;

const refusalSchema = z.object({ message: z.string() });

/** The server said no: `status` 401 means this pairing no longer works. */
export class BridgeRefusedError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "BridgeRefusedError";
    this.status = status;
  }
}

const refusedBy = async (response: Response) => {
  const parsed = refusalSchema.safeParse(await response.json().catch(() => null));

  return new BridgeRefusedError(
    response.status,
    parsed.success ? parsed.data.message : `The server answered ${response.status}.`,
  );
};

/** `https://app.example.com/anything` → `https://app.example.com`: the bridge's routes are at its root. */
export const appOrigin = (url: string) => {
  const parsed = new URL(url);

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`${url} isn't an http(s) URL.`);
  }

  return parsed.origin;
};

const headersOf = (bypass: string | null) =>
  [
    [BRIDGE_PROTOCOL_HEADER, String(BRIDGE_PROTOCOL)],
    ["x-vercel-protection-bypass", bypass],
  ].filter((entry): entry is [string, string] => entry[1] !== null);

const call = async (
  pairing: Pick<Pairing, "bypass" | "token" | "url">,
  path: string,
  init: RequestInit,
) => {
  const response = await fetch(`${pairing.url}/api/bridge/${path}`, {
    ...init,
    headers: new Headers([
      ...new Headers(init.headers),
      ...headersOf(pairing.bypass),
      ["authorization", `Bearer ${pairing.token}`],
    ]),
  });

  if (!response.ok) {
    throw await refusedBy(response);
  }

  return response;
};

export const claim = async (url: string, code: string, bypass: string | null) => {
  const response = await fetch(`${url}/api/bridge/pair`, {
    body: JSON.stringify({ code }),
    headers: new Headers([["content-type", "application/json"], ...headersOf(bypass)]),
    method: "POST",
    signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw await refusedBy(response);
  }

  return { ...bridgeClaimSchema.parse(await response.json()), bypass, url } satisfies Pairing;
};

export const standing = async (pairing: Pairing) => {
  const response = await call(pairing, "status", {
    method: "GET",
    signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
  });

  return bridgeStandingSchema.parse(await response.json());
};

/**
 * Hands each frame for this computer to `receive` as the server streams it, until the server ends
 * the poll (after holding it as long as it holds one) or `signal` aborts. `reached` runs once the
 * server answers.
 */
export const poll = async (
  pairing: Pairing,
  signal: AbortSignal,
  receive: (frames: Frame[]) => void,
  reached: () => void,
) => {
  const response = await call(pairing, "poll", {
    method: "POST",
    signal: AbortSignal.any([signal, AbortSignal.timeout(POLL_TIMEOUT_MS)]),
  });

  reached();

  if (response.body === null) {
    return;
  }

  const read = frameReader();
  const chunks: AsyncIterable<Uint8Array> = response.body;

  for await (const chunk of chunks) {
    receive(read(chunk));
  }
};

export const post = async (pairing: Pairing, frames: readonly Frame[]) => {
  await call(pairing, "frames", {
    body: encodeFrames(frames),
    headers: { "content-type": FRAME_CONTENT_TYPE },
    method: "POST",
    signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
  });
};

export const stop = async (pairing: Pairing) => {
  await call(pairing, "stop", { method: "POST", signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
};

export const unpair = async (pairing: Pairing) => {
  await call(pairing, "unpair", { method: "POST", signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
};

/** A copy's report; a login report answers the copy's other side, held for that copy alone. */
export const report = async (pairing: Pairing, sent: CopyReport, signal?: AbortSignal) => {
  const timeout = AbortSignal.timeout(CALL_TIMEOUT_MS);

  const response = await call(pairing, "copy", {
    body: JSON.stringify(sent),
    headers: { "content-type": "application/json" },
    method: "POST",
    signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
  });

  return sent.kind === "login" ? remoteLoginSchema.parse(await response.json()) : null;
};
