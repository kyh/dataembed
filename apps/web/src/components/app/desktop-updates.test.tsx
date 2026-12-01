import "@repo/ui/test/browser";

import assert from "node:assert/strict";

import { Toaster } from "@repo/ui/components/sonner";
import { buttonNamed, click, mount, settled, settledUntil } from "@repo/ui/test/client-render";
import { toast } from "sonner";
import { describe, test } from "vitest";
import type { TestContext } from "vitest";

import type { DesktopUpdateState } from "#/lib/desktop-bridge.ts";
import { emitFromShell, standInShell } from "#/lib/desktop-shell.test-utils.ts";

import { DesktopUpdates } from "./desktop-updates.tsx";

const AVAILABLE: DesktopUpdateState = { status: "available", version: "1.2.0" };

type Answer = (command: string) => DesktopUpdateState | Promise<DesktopUpdateState>;

const openPage = async (t: TestContext, where: "app" | "tab", answer: Answer) => {
  const shell = where === "app" ? standInShell(answer) : null;
  const sent = shell?.sent ?? [];

  const toaster = await mount(<Toaster />);
  const updates = await mount(<DesktopUpdates />);
  t.onTestFinished(async () => {
    await updates.unmount();
    toast.dismiss();
    await toaster.unmount();
    shell?.restore();
  });

  return {
    offered: (label: string) => buttonNamed(label, toaster.container),
    offers: (label: string) => buttonNamed(label, toaster.container) !== undefined,
    progress: () =>
      toaster.container.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow") ??
      null,
    sent,
    text: () => toaster.container.textContent ?? "",
    toasts: () => toaster.container.querySelectorAll("[data-sonner-toast]").length,
  };
};

const report = async (state: Record<string, string | number>) => {
  await settled(() => {
    emitFromShell("update-state", state);
  });
};

describe("the Mac app's updates", () => {
  test("in a browser tab, ask nothing and show nothing", async (t) => {
    const page = await openPage(t, "tab", () => AVAILABLE);

    assert.deepEqual(page.sent, []);
    assert.equal(page.toasts(), 0);
  });

  test("one toast follows the app's reports, each action sending its command", async (t) => {
    const download = Promise.withResolvers<DesktopUpdateState>();

    const page = await openPage(t, "app", async (command) =>
      command === "download_update" ? await download.promise : AVAILABLE,
    );

    await settledUntil(() => page.offers("Download"));
    assert.deepEqual(page.sent, ["update_state"], "the page reads the app's check, never its own");

    await click(page.offered("Download"));
    assert.deepEqual(page.sent, ["update_state", "download_update"]);
    assert.equal(page.toasts(), 1);

    await report({ downloadPercent: 40, status: "downloading" });
    await report({ status: "downloading" });
    await report({ status: "rebooting" });
    assert.equal(page.progress(), "40");
    assert.equal(page.offers("Download"), false);

    download.resolve({ status: "downloaded", version: "1.2.0" });
    await settledUntil(() => page.offers("Restart"));
    assert.equal(page.progress(), null);
    await click(page.offered("Restart"));
    assert.equal(page.sent.at(-1), "install_update");

    await report({ message: "The network connection was lost.", status: "error" });
    assert.ok(page.text().includes("The network connection was lost."));
    await click(page.offered("Try again"));
    assert.equal(page.sent.at(-1), "check_for_updates");
    assert.equal(page.toasts(), 1);

    await report({ status: "idle" });
    await settledUntil(() => page.toasts() === 0);
  });

  test("a page load shows nothing while the app holds no update", async (t) => {
    const page = await openPage(t, "app", () => ({ status: "idle" }));

    await settledUntil(() => page.sent.length > 0);
    assert.deepEqual(page.sent, ["update_state"]);
    assert.equal(page.toasts(), 0);
  });

  test("a command the app refuses shows as a failed update", async (t) => {
    const page = await openPage(t, "app", () => {
      throw new Error("check_for_updates not allowed");
    });

    await settledUntil(() => page.offers("Try again"));
  });
});
