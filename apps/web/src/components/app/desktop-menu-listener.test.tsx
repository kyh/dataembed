import "@repo/ui/test/browser";

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { mount, settled } from "@repo/ui/test/client-render";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";

import { emitFromShell, standInShell } from "@/lib/desktop-shell.test-utils";

import { DesktopMenuListener } from "./desktop-menu-listener";

const nowhere = () => null;

const at = (path: string) => window.history.pushState(null, "", path);

const choose = (action: string | number) =>
  settled(() => {
    emitFromShell("menu-action", action);
  });

describe("the Mac app's menu", () => {
  test("Settings… opens the settings of the workspace on screen, and nothing outside one", async (t) => {
    const shell = standInShell(nowhere);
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
      shell.restore();
      at("/");
    });

    at("/acme-k3x9q0/objects/deals/42");
    await choose("open-settings");
    assert.deepEqual(pushed, ["/acme-k3x9q0/settings"]);

    for (const path of ["/", "/docs", "/workspaces", "/auth/login"]) {
      at(path);
      // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
      await choose("open-settings");
    }

    at("/acme-k3x9q0");
    await choose("check-for-updates");
    await choose(7);
    assert.deepEqual(pushed, ["/acme-k3x9q0/settings"]);
  });
});
