import { buttonNamed, click, mount, settled, settledUntil } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";
import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { toast, Toaster } from "@repo/ui/components/sonner";

import type { DesktopUpdateState } from "@/lib/desktop-bridge";

import { DesktopUpdates } from "./desktop-updates";

const AVAILABLE: DesktopUpdateState = { status: "available", version: "1.2.0" };

type Answer = (command: string) => DesktopUpdateState | Promise<DesktopUpdateState>;

/**
 * Opens a page with the updates on it, in the Mac app or a browser tab. Tauri's own fake stands in
 * for the app: it answers each command and carries events.
 */
const openPage = async (t: TestContext, where: "app" | "tab", answer: Answer) => {
  const sent: string[] = [];
  mockIPC(
    (command) => {
      sent.push(command);
      return answer(command);
    },
    { shouldMockEvents: where === "app" },
  );
  if (where === "app") {
    Object.assign(globalThis, { isTauri: true });
  }
  const toaster = await mount(<Toaster />);
  const updates = await mount(<DesktopUpdates />);
  t.after(async () => {
    await updates.unmount();
    toast.dismiss();
    await toaster.unmount();
    clearMocks();
    Reflect.deleteProperty(globalThis, "isTauri");
  });
  // Strings and booleans only: a failed assertion on a DOM node prints the whole window.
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

/** A frame as the app emits it, malformed ones included. */
const report = (state: Record<string, string | number>) =>
  settled(() => {
    void emit("update-state", state);
  });

const choose = (action: string) =>
  settled(() => {
    void emit("menu-action", action);
  });

describe("the Mac app's updates", () => {
  test("in a browser tab, ask nothing and show nothing", async (t) => {
    const page = await openPage(t, "tab", () => AVAILABLE);

    assert.deepEqual(page.sent, []);
    assert.equal(page.toasts(), 0);
  });

  test("one toast follows the app's reports, each action sending its command", async (t) => {
    const download = Promise.withResolvers<DesktopUpdateState>();
    const page = await openPage(t, "app", (command) =>
      command === "download_update" ? download.promise : AVAILABLE,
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

    await report({ status: "not-available" });
    await settledUntil(() => page.toasts() === 0);
  });

  test("Check for Updates… says when there's nothing new, and shows an update under way", async (t) => {
    let checked: DesktopUpdateState = { status: "not-available" };
    const page = await openPage(t, "app", (command) =>
      command === "check_for_updates" ? checked : { status: "not-available" },
    );
    await settledUntil(() => page.sent.length > 0);
    assert.equal(page.toasts(), 0, "a page load says nothing when there's nothing new");

    await choose("open-settings");
    assert.deepEqual(page.sent, ["update_state"]);

    await choose("check-for-updates");
    await settledUntil(() => page.text().includes("Dataembed is up to date"));
    assert.deepEqual(page.sent, ["update_state", "check_for_updates"]);
    await report({ status: "not-available" });
    assert.ok(
      page.text().includes("Dataembed is up to date"),
      "the app's report leaves the answer",
    );

    checked = { downloadPercent: 60, status: "downloading" };
    await choose("check-for-updates");
    await settledUntil(() => page.progress() === "60");
  });

  test("a command the app refuses shows as a failed update", async (t) => {
    const page = await openPage(t, "app", () => {
      throw new Error("check_for_updates not allowed");
    });

    await settledUntil(() => page.offers("Try again"));
  });
});
