import type { Bridge } from "@repo/contract/bridge/bridge-schema";

import type { DesktopBridgeState } from "#/lib/desktop-bridge.ts";

type Relaying = Extract<DesktopBridgeState, { status: "reconnecting" | "running" }>;

/**
 * This Mac as the workspace's settings show it. `serving`: it relays for one of this workspace's
 * bridges; `elsewhere`: for another workspace's. `stopped`: its relay ended, `paired` while it
 * still keeps a pairing, and `again` this workspace's bridge to pair again, if it has one.
 */
export type ThisMac =
  | { kind: "loading" }
  | { kind: "unsupported" }
  | { kind: "unpaired" }
  | { bridge: Bridge; kind: "serving"; state: Relaying }
  | { kind: "elsewhere"; state: Relaying }
  | { again: Bridge | null; kind: "stopped"; message: string; paired: boolean };

/**
 * `read`: the shell's answer, undefined until it lands and null from an app that can't run a
 * bridge. `bridges`: the workspace's, undefined only while they load: a failed read passes none.
 */
export const thisMacOf = (
  read: DesktopBridgeState | null | undefined,
  bridges: readonly Bridge[] | undefined,
) => {
  if (read === undefined) {
    return { kind: "loading" } satisfies ThisMac;
  }

  if (read === null) {
    return { kind: "unsupported" } satisfies ThisMac;
  }

  if (read.status === "unpaired") {
    return { kind: "unpaired" } satisfies ThisMac;
  }

  if (bridges === undefined) {
    return { kind: "loading" } satisfies ThisMac;
  }

  const listed = bridges.find((bridge) => bridge.id === read.bridge);

  switch (read.status) {
    case "running":
    case "reconnecting": {
      return listed === undefined
        ? ({ kind: "elsewhere", state: read } satisfies ThisMac)
        : ({ bridge: listed, kind: "serving", state: read } satisfies ThisMac);
    }

    case "error": {
      return {
        again: listed ?? null,
        kind: "stopped",
        message: read.message,
        paired: read.bridge !== null,
      } satisfies ThisMac;
    }

    default: {
      return read satisfies never;
    }
  }
};
