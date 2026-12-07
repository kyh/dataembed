import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Bridge } from "@repo/contract/bridge/bridge-schema";

import type { DesktopBridgeState } from "#/lib/desktop-bridge.ts";

import { thisMacOf } from "./this-mac.ts";

const ours = {
  createdAt: "2026-12-01T10:00:00.000Z",
  dataSources: [],
  id: "bridge-ours",
  name: "Kim's MacBook",
  owner: { name: "Kim" },
  status: { lastSeenAt: "2026-12-01T10:00:00.000Z", state: "online" },
} satisfies Bridge;

const running = (bridge: string) =>
  ({
    bridge,
    name: "Kim's MacBook",
    status: "running",
    tunnels: 0,
    workspace: "Acme",
  }) satisfies DesktopBridgeState;

const stopped = (bridge: string | null) =>
  ({
    bridge,
    message: "This computer's pairing was revoked.",
    status: "error",
  }) satisfies DesktopBridgeState;

describe("thisMacOf", () => {
  test("is loading until the shell answers", () => {
    assert.deepEqual(thisMacOf(undefined, [ours]), { kind: "loading" });
  });

  test("is unsupported when the app can't run a bridge", () => {
    assert.deepEqual(thisMacOf(null, [ours]), { kind: "unsupported" });
  });

  test("is unpaired before the workspace's bridges land", () => {
    assert.deepEqual(thisMacOf({ status: "unpaired" }, undefined), { kind: "unpaired" });
  });

  test("is loading while a paired Mac waits for the workspace's bridges", () => {
    assert.deepEqual(thisMacOf(running(ours.id), undefined), { kind: "loading" });
    assert.deepEqual(thisMacOf(stopped(ours.id), undefined), { kind: "loading" });
  });

  test("serves this workspace when it relays for one of its bridges", () => {
    assert.deepEqual(thisMacOf(running(ours.id), [ours]), {
      bridge: ours,
      kind: "serving",
      state: running(ours.id),
    });
  });

  test("serves elsewhere when it relays for a bridge this workspace doesn't list", () => {
    assert.deepEqual(thisMacOf(running("bridge-theirs"), [ours]), {
      kind: "elsewhere",
      state: running("bridge-theirs"),
    });
  });

  test("reconnecting reads like running", () => {
    const reconnecting = {
      bridge: ours.id,
      message: "Reconnecting…",
      name: "Kim's MacBook",
      status: "reconnecting",
    } satisfies DesktopBridgeState;

    assert.deepEqual(thisMacOf(reconnecting, [ours]), {
      bridge: ours,
      kind: "serving",
      state: reconnecting,
    });
  });

  test("a stopped relay pairs this workspace's bridge again when it lists it", () => {
    assert.deepEqual(thisMacOf(stopped(ours.id), [ours]), {
      again: ours,
      kind: "stopped",
      message: "This computer's pairing was revoked.",
      paired: true,
    });
  });

  test("a stopped relay for a bridge not listed pairs a new one, while still keeping its pairing", () => {
    assert.deepEqual(thisMacOf(stopped("bridge-gone"), [ours]), {
      again: null,
      kind: "stopped",
      message: "This computer's pairing was revoked.",
      paired: true,
    });
  });

  test("a stopped relay with no pairing kept has nothing to stop", () => {
    assert.deepEqual(thisMacOf(stopped(null), [ours]), {
      again: null,
      kind: "stopped",
      message: "This computer's pairing was revoked.",
      paired: false,
    });
  });
});
