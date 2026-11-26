import { createHash, randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import { BRIDGE_PAIR_PATH, pairingCodeOfKey } from "@repo/contract/bridge/bridge-schema";

import { BridgeRefusedError } from "./client";

export interface PairingAsk {
  /** What the workspace calls this computer, until someone renames it there. */
  name: string;
  url: string;
  workspace: string | undefined;
}

/**
 * A pairing this computer asks for: the secret it keeps and claims its credential with, the key
 * (its hash) the pairing page is opened with, and the code both show, for a person to compare.
 */
export const newPairing = () => {
  const secret = randomBytes(32).toString("base64url");
  const key = createHash("sha256").update(secret).digest("hex");

  return { code: pairingCodeOfKey(key), key, secret };
};

/**
 * What opens `url` in the default browser on `platform`, its arguments passed as they are, with no
 * shell: Windows' `cmd /c start` would split a link at its `&`, so it goes to `rundll32`'s URL
 * handler instead.
 */
export const browserCommand = (platform: NodeJS.Platform, url: string) => {
  if (platform === "darwin") {
    return { args: [url], file: "open" };
  }

  return platform === "win32"
    ? { args: ["url.dll,FileProtocolHandler", url], file: "rundll32" }
    : { args: [url], file: "xdg-open" };
};

/** The page an owner or admin confirms the pairing on: the key, never the secret. */
export const pairingLink = (ask: PairingAsk, key: string) => {
  const link = new URL(BRIDGE_PAIR_PATH, ask.url);
  link.searchParams.set("key", key);
  link.searchParams.set("computer", ask.name);

  if (ask.workspace !== undefined) {
    link.searchParams.set("workspace", ask.workspace);
  }

  return link.toString();
};

/**
 * Claims with `secret` every `everyMs` until someone confirms the pairing, while the server answers
 * that no one has yet (400), for at most `waitMs`. Any other refusal ends it at once.
 */
export const waitForClaim = async <T>(
  claim: (secret: string) => Promise<T>,
  secret: string,
  timing: { everyMs: number; waitMs: number },
) => {
  const deadline = Date.now() + timing.waitMs;

  while (Date.now() < deadline) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- each poll or retry waits on the one before
      return await claim(secret);
    } catch (error) {
      if (!(error instanceof BridgeRefusedError) || error.status !== 400) {
        throw error;
      }
    }

    // oxlint-disable-next-line no-await-in-loop -- each poll or retry waits on the one before
    await sleep(timing.everyMs);
  }

  throw new Error("No one confirmed the pairing in time: run pnpm bridge again.");
};
