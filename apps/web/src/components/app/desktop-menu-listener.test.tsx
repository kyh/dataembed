import "@repo/ui/test/browser";

import assert from "node:assert/strict";

import { runInOrder } from "@repo/contract/run-in-order";
import { mount, settled } from "@repo/ui/test/client-render";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { describe, test } from "vitest";

import { emitFromShell, standInShell } from "#/lib/desktop-shell.test-utils.ts";

import { DesktopMenuListener } from "./desktop-menu-listener.tsx";

const nowhere = () => null;

const at = (path: string) => {
  window.history.pushState(null, "", path);
};

const choose = async (action: string | number) => {
  await settled(() => {
    emitFromShell("menu-action", action);
  });
};

describe("the Mac app's menu", () => {
  test("Settings… opens the settings of the workspace on screen, and nothing outside one", async (t) => {
    const shell = standInShell(nowhere);
    const pushed: string[] = [];

    const router: AppRouterInstance = {
      back: () => {
        nowhere();
      },
      bfcacheId: "test",
      forward: () => {
        nowhere();
      },
      prefetch: () => {
        nowhere();
      },
      push: (href) => {
        pushed.push(href);
      },
      refresh: () => {
        nowhere();
      },
      replace: () => {
        nowhere();
      },
    };

    const listener = await mount(
      <AppRouterContext value={router}>
        <DesktopMenuListener />
      </AppRouterContext>,
    );

    t.onTestFinished(async () => {
      await listener.unmount();
      shell.restore();
      at("/");
    });

    at("/acme-k3x9q0/objects/deals/42");
    await choose("open-settings");
    assert.deepEqual(pushed, ["/acme-k3x9q0/settings"]);

    await runInOrder(["/", "/docs", "/workspaces", "/auth/login"], async (path) => {
      at(path);
      await choose("open-settings");
    });

    at("/acme-k3x9q0");
    await choose("check-for-updates");
    await choose(7);
    assert.deepEqual(pushed, ["/acme-k3x9q0/settings"]);
  });
});
