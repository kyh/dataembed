import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { DesktopBridgeState } from "./desktop-bridge.ts";
import { bridgeOf } from "./desktop-bridge.ts";

const running = {
  bridge: "bridge-1",
  name: "Kim's MacBook",
  status: "running",
  tunnels: 0,
  workspace: "Acme",
} satisfies DesktopBridgeState;

const refused = async () =>
  await Promise.reject(new Error("bridge_state is answered only for the web app"));

describe("a shell older than the page", () => {
  const older = bridgeOf({ updateState: async () => await Promise.resolve({ status: "idle" }) });

  test("keeps the commands it has", async () => {
    assert.deepEqual(await older.updateState(), { status: "idle" });
  });

  test("answers a command it predates with that command's fallback", async () => {
    assert.equal(await older.bridgeState(), null);
    assert.equal(await older.discoverDatabases(), null);
    assert.equal(await older.takeConnection(), null);
    assert.equal(
      await older.notify({ body: "Body", path: "/acme", tag: "tag", title: "Title" }),
      null,
    );
    assert.deepEqual(await older.checkForUpdates(), {
      message: "The app couldn't reach its updater.",
      status: "error",
    });
    assert.deepEqual(await older.pairBridge("ABCD"), {
      bridge: null,
      message: "This version of the Mac app can't do that: update it.",
      status: "error",
    });
  });

  test("never fires an event it predates, and can still be unsubscribed", () => {
    const seen: string[] = [];

    const unsubscribe = older.onUpdateState((state) => {
      seen.push(state.status);
    });

    unsubscribe();
    assert.deepEqual(seen, []);
  });
});

describe("what the shell answers", () => {
  test("is parsed, and a malformed answer is null", async () => {
    const shell = bridgeOf({
      bridgeState: async () => await Promise.resolve(running),
      discoverDatabases: async () => await Promise.resolve({ computer: 1 }),
    });

    assert.deepEqual(await shell.bridgeState(), running);
    assert.equal(await shell.discoverDatabases(), null);
  });

  test("a rejection is null, or the error state where the command has one", async () => {
    const shell = bridgeOf({
      bridgeState: refused,
      checkForUpdates: refused,
      pairBridge: refused,
    });

    assert.equal(await shell.bridgeState(), null);
    assert.deepEqual(await shell.checkForUpdates(), {
      message: "The app couldn't reach its updater.",
      status: "error",
    });
    assert.deepEqual(await shell.pairBridge("ABCD"), {
      bridge: null,
      message: "bridge_state is answered only for the web app",
      status: "error",
    });
  });

  test("an event reaches the listener only when it parses", () => {
    const listeners: ((payload: string | DesktopBridgeState) => void)[] = [];
    let unsubscribed = false;

    const shell = bridgeOf({
      onBridgeState: (listener: (payload: string | DesktopBridgeState) => void) => {
        listeners.push(listener);

        return () => {
          unsubscribed = true;
        };
      },
    });

    const seen: DesktopBridgeState[] = [];

    const unsubscribe = shell.onBridgeState((state) => {
      seen.push(state);
    });

    for (const listener of listeners) {
      listener("not a state");
      listener(running);
    }

    unsubscribe();
    assert.deepEqual(seen, [running]);
    assert.equal(unsubscribed, true);
  });
});
