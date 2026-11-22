import "@repo/ui/test/browser";

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { mount, settled } from "@repo/ui/test/client-render";
import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";

import { DesktopMenuListener } from "./desktop-menu-listener";

const nowhere = () => null;

const at = (path: string) => window.history.pushState(null, "", path);

const choose = (action: string | number) =>
  settled(() => {
    void emit("menu-action", action);
  });

describe("the Mac app's menu", () => {
  test("Settings… opens the settings of the workspace on screen, and nothing outside one", async (t) => {
    // oxlint-disable-next-line landmines-testing/no-test-doubles -- the Mac app's IPC exists only inside its native shell; Tauri's own mocks stand in for it here
    mockIPC(nowhere, { shouldMockEvents: true });
    // oxlint-disable-next-line landmines-testing/no-test-doubles -- isTauri is set by the native shell, which a test page has none of
    Object.assign(globalThis, { isTauri: true });
    const pushed: string[] = [];

    const router: AppRouterInstance = {
      back: nowhere,
      bfcacheId: "test",
      forward: nowhere,
      prefetch: nowhere,
      push: (href) => {
        pushed.push(href);
      },
      refresh: nowhere,
      replace: nowhere,
    };

    const listener = await mount(
      <AppRouterContext value={router}>
        <DesktopMenuListener />
      </AppRouterContext>,
    );

    t.after(async () => {
      await listener.unmount();
      clearMocks();
      // oxlint-disable-next-line landmines-testing/no-test-doubles -- undoes the stand-in for the native shell's isTauri flag
      Reflect.deleteProperty(globalThis, "isTauri");
      at("/");
    });

    at("/acme-k3x9q0/objects/deals/42");
    await choose("open-settings");
    assert.deepEqual(pushed, ["/acme-k3x9q0/settings"]);

    for (const path of ["/", "/docs", "/workspaces", "/auth/login"]) {
      at(path);
      await choose("open-settings");
    }

    at("/acme-k3x9q0");
    await choose("check-for-updates");
    await choose(7);
    assert.deepEqual(pushed, ["/acme-k3x9q0/settings"]);
  });
});
