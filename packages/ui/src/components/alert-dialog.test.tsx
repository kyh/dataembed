import "../test/browser.ts";

import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";

import { describe, test, vi } from "vitest";
import type { TestContext } from "vitest";

import { buttonNamed, mount, pressEscape, settled, shownAlert } from "../test/client-render.ts";
import { alertDialog, GlobalAlertDialog } from "./alert-dialog.tsx";
import type { AlertHandle, AlertOptions } from "./alert-dialog.tsx";

interface HeldAction {
  readonly onClick: () => Promise<void>;
  readonly release: (failure?: Error) => Promise<void>;
  readonly runs: () => number;
}

interface HeldRun {
  readonly reject: (failure: Error) => void;
  readonly resolve: () => void;
}

const holdAction: () => HeldAction = () => {
  const runs: HeldRun[] = [];

  return {
    onClick: async () => {
      // oxlint-disable-next-line promise/avoid-new -- an action the test settles when it chooses; this package types to ES2023, its browsers', which has no Promise.withResolvers
      await new Promise<void>((resolve, reject) => {
        runs.push({ reject, resolve });
      });
    },
    release: async (failure) => {
      await settled(() => {
        for (const run of runs) {
          if (failure) {
            run.reject(failure);
          } else {
            run.resolve();
          }
        }
      });
    },
    runs: () => runs.length,
  };
};

const mountRoot = async (t: TestContext) => {
  const root = await mount(<GlobalAlertDialog />);
  t.onTestFinished(root.unmount);
};

const open = async (t: TestContext, title: string, options: AlertOptions) => {
  const opened: AlertHandle[] = [];
  await settled(() => {
    opened.push(alertDialog.open(title, options));
  });
  const [handle] = opened;
  assert.ok(handle);
  t.onTestFinished(handle.close);

  return handle;
};

const shownTitle = () => shownAlert()?.querySelector("h2")?.textContent ?? null;

const press = async (name: string) => {
  await settled(() => {
    const button = buttonNamed(name);
    assert.ok(button, `a ${name} button`);
    button.click();
  });
};

const isRunning = (label: string) => buttonNamed(label)?.dataset.disabled !== undefined;

const peek = async (handle: AlertHandle) =>
  await Promise.race([handle.outcome, setImmediate("pending")]);

describe("alertDialog", () => {
  test("runs a confirmed action once, showing it running, then closes confirmed", async (t) => {
    await mountRoot(t);
    const action = holdAction();

    const handle = await open(t, "Delete it?", {
      action: { label: "Delete", onClick: action.onClick },
    });

    await press("Delete");
    assert.ok(isRunning("Delete"));
    await press("Delete");
    await press("Cancel");
    await pressEscape();
    assert.equal(action.runs(), 1);
    assert.equal(shownTitle(), "Delete it?", "a running action's dialog stays");
    assert.equal(await peek(handle), "pending");

    await action.release();
    assert.equal(await handle.outcome, "confirmed");
    assert.equal(shownTitle(), null);
  });

  test("closes failed when the action throws or rejects, and never rejects", async (t) => {
    await mountRoot(t);

    const throwing = await open(t, "Now?", {
      action: {
        label: "Go",
        onClick: () => {
          throw new Error("refused");
        },
      },
    });

    await press("Go");
    assert.equal(await throwing.outcome, "failed");
    assert.equal(shownTitle(), null);

    const action = holdAction();
    const rejecting = await open(t, "Later?", { action: { label: "Go", onClick: action.onClick } });
    await press("Go");
    await action.release(new Error("refused"));
    assert.equal(await rejecting.outcome, "failed");
    assert.equal(shownTitle(), null);
  });

  test("resolves dismissed on Cancel or Escape", async (t) => {
    await mountRoot(t);
    const cancelled = await open(t, "Leave?", { action: { label: "Leave" } });
    await press("Cancel");
    assert.equal(await cancelled.outcome, "dismissed");
    assert.equal(shownTitle(), null);

    const escaped = await open(t, "Leave now?", { action: { label: "Leave" } });
    await pressEscape();
    assert.equal(await escaped.outcome, "dismissed");
    assert.equal(shownTitle(), null);
  });

  test("keeps a closing dialog's content through its exit animation, its buttons doing nothing", async (t) => {
    await mountRoot(t);
    const exit = new Animation();
    // oxlint-disable-next-line landmines-testing/no-test-doubles -- happy-dom runs no CSS animations: holds the exit animation open
    vi.spyOn(Element.prototype, "getAnimations").mockImplementation(function held(this: Element) {
      return this.matches('[role="alertdialog"][data-closed]') ? [exit] : [];
    });
    const action = holdAction();

    const handle = await open(t, "Delete it?", {
      action: { label: "Delete", onClick: action.onClick },
    });

    await press("Cancel");
    assert.equal(await handle.outcome, "dismissed");
    const closing = shownAlert();
    assert.ok(
      closing instanceof HTMLElement && closing.dataset.closed !== undefined,
      "it animates out",
    );
    assert.equal(shownTitle(), "Delete it?");
    await press("Delete");
    assert.equal(action.runs(), 0);

    await settled(() => {
      exit.finish();
    });
    assert.equal(shownAlert(), null);
  });

  test("dismisses an asking dialog another opens over", async (t) => {
    await mountRoot(t);
    const first = await open(t, "First?", { action: { label: "OK" } });
    await open(t, "Second?", { action: { label: "OK" } });
    assert.equal(await first.outcome, "dismissed");
    assert.equal(shownTitle(), "Second?");
  });

  test("leaves a dialog opened over a running one asking when the first action ends", async (t) => {
    await mountRoot(t);
    const action = holdAction();
    const first = await open(t, "First?", { action: { label: "OK", onClick: action.onClick } });
    await press("OK");
    const second = await open(t, "Second?", { action: { label: "Yes" } });
    await action.release();
    assert.equal(await first.outcome, "confirmed");
    assert.equal(shownTitle(), "Second?");
    assert.ok(!isRunning("Yes"));
    assert.equal(await peek(second), "pending");
  });

  test("closes only its own dialog, and mid-action waits for the action", async (t) => {
    await mountRoot(t);
    const first = await open(t, "First?", { action: { label: "OK" } });
    const second = await open(t, "Second?", { action: { label: "OK" } });
    await settled(first.close);
    assert.equal(shownTitle(), "Second?");
    await settled(second.close);
    await settled(second.close);
    assert.equal(await second.outcome, "dismissed");
    assert.equal(shownTitle(), null);

    const action = holdAction();
    const running = await open(t, "Running?", { action: { label: "OK", onClick: action.onClick } });
    await press("OK");
    await settled(running.close);
    assert.equal(shownTitle(), null);
    assert.equal(await peek(running), "pending");
    await action.release();
    assert.equal(await running.outcome, "confirmed");
  });

  test("confirms at once, never running, without an action to run", async (t) => {
    await mountRoot(t);
    const disabled: Node[] = [];

    const observer = new MutationObserver((records) => {
      disabled.push(...records.map((record) => record.target));
    });

    observer.observe(document.body, { attributeFilter: ["data-disabled"], subtree: true });
    t.onTestFinished(() => {
      observer.disconnect();
    });
    const handle = await open(t, "Allow?", { action: { label: "Allow" } });
    await press("Allow");
    assert.equal(await handle.outcome, "confirmed");
    assert.equal(shownTitle(), null);
    assert.deepEqual(disabled, []);
  });

  test("shows a dialog opened before its root mounted, once it does", async (t) => {
    // oxlint-disable-next-line landmines-testing/no-test-doubles -- silences the warning the code under test logs on purpose
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const early = alertDialog.open("Early?", { action: { label: "OK" } });
    t.onTestFinished(early.close);
    await mountRoot(t);
    assert.equal(shownTitle(), "Early?");
    await press("OK");
    assert.equal(await early.outcome, "confirmed");
  });
});
