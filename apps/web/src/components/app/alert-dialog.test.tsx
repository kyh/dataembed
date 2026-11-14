import {
  buttonNamed,
  click,
  mount,
  openAlert,
  pressEscape,
  settled,
  settledUntil,
} from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";

import { alertDialog, GlobalAlertDialog } from "@repo/ui/components/alert-dialog";
import type { AlertHandle, AlertOptions } from "@repo/ui/components/alert-dialog";

interface HeldAction {
  readonly onClick: () => Promise<void>;
  /** Settles every run so far: resolved, or rejected with `failure`. */
  readonly release: (failure?: Error) => void;
  readonly runs: () => number;
}

interface HeldRun {
  readonly reject: (failure: Error) => void;
  readonly resolve: () => void;
}

const holdAction = (): HeldAction => {
  const runs: HeldRun[] = [];
  return {
    onClick: () =>
      // oxlint-disable-next-line promise/avoid-new -- an action the test settles when it chooses
      new Promise<void>((resolve, reject) => {
        runs.push({ reject, resolve });
      }),
    release: (failure) => {
      for (const run of runs) {
        if (failure) {
          run.reject(failure);
        } else {
          run.resolve();
        }
      }
    },
    runs: () => runs.length,
  };
};

/** The dialog as the root layout mounts it, for this test alone. */
const mountDialog = async (t: TestContext) => {
  const page = await mount(<GlobalAlertDialog />);
  t.after(page.unmount);
};

const open = async (title: string, options: AlertOptions) => {
  const handles: AlertHandle[] = [];
  await settled(() => handles.push(alertDialog.open(title, options)));
  const [handle] = handles;
  assert.ok(handle);
  return handle;
};

/** Whether the button named `name` is there and takes no press: disabled, or running. */
const isDisabled = (name: string) => {
  const button = buttonNamed(name);
  assert.ok(button, name);
  return button.dataset.disabled !== undefined;
};

/** The title of the dialog on screen, or null with none open. */
const shownTitle = () => openAlert()?.querySelector("h2")?.textContent ?? null;

const closed = () => settledUntil(() => shownTitle() === null);

/** The outcome if it has settled, else `pending`. */
const peek = (handle: AlertHandle) => Promise.race([handle.outcome, setImmediate("pending")]);

describe("the alert dialog", () => {
  test("runs a confirmed action once, showing it running, then closes confirmed", async (t) => {
    await mountDialog(t);
    const action = holdAction();
    const handle = await open("Delete it?", {
      action: { label: "Delete", onClick: action.onClick },
    });
    assert.equal(shownTitle(), "Delete it?");

    await click(buttonNamed("Delete"));
    assert.ok(isDisabled("Delete"), "the action shows it runs");
    assert.ok(isDisabled("Cancel"));
    await click(buttonNamed("Delete"));
    await click(buttonNamed("Cancel"));
    await pressEscape();
    assert.equal(action.runs(), 1);
    assert.equal(shownTitle(), "Delete it?", "a running action's dialog stays");
    assert.equal(await peek(handle), "pending");

    await settled(() => action.release());
    assert.equal(await handle.outcome, "confirmed");
    await closed();
  });

  test("closes failed when the action throws or rejects, and never rejects", async (t) => {
    await mountDialog(t);
    const throwing = await open("Now?", {
      action: {
        label: "Go",
        onClick: () => {
          throw new Error("refused");
        },
      },
    });
    await click(buttonNamed("Go"));
    assert.equal(await throwing.outcome, "failed");
    await closed();

    const action = holdAction();
    const rejecting = await open("Later?", { action: { label: "Go", onClick: action.onClick } });
    await click(buttonNamed("Go"));
    await settled(() => action.release(new Error("refused")));
    assert.equal(await rejecting.outcome, "failed");
    await closed();
  });

  test("Cancel and Escape dismiss an asking dialog", async (t) => {
    await mountDialog(t);
    const cancelled = await open("Leave?", { action: { label: "Leave" } });
    await click(buttonNamed("Cancel"));
    assert.equal(await cancelled.outcome, "dismissed");
    await closed();

    const escaped = await open("Leave?", { action: { label: "Leave" } });
    await pressEscape();
    assert.equal(await escaped.outcome, "dismissed");
    await closed();
  });

  test("dismisses an asking dialog another opens over", async (t) => {
    await mountDialog(t);
    const first = await open("First?", { action: { label: "OK" } });
    await open("Second?", { action: { label: "OK" } });
    assert.equal(await first.outcome, "dismissed");
    assert.equal(shownTitle(), "Second?");
  });

  test("leaves a dialog opened over a running one asking when the first action ends", async (t) => {
    await mountDialog(t);
    const action = holdAction();
    const first = await open("First?", { action: { label: "OK", onClick: action.onClick } });
    await click(buttonNamed("OK"));
    const second = await open("Second?", { action: { label: "Fine" } });
    await settled(() => action.release());
    assert.equal(await first.outcome, "confirmed");
    assert.equal(shownTitle(), "Second?");
    assert.ok(!isDisabled("Fine"), "the second still asks");
    assert.equal(await peek(second), "pending");
  });

  test("closes only its own dialog, and mid-action waits for the action", async (t) => {
    await mountDialog(t);
    const first = await open("First?", { action: { label: "OK" } });
    const second = await open("Second?", { action: { label: "OK" } });
    await settled(first.close);
    assert.equal(shownTitle(), "Second?");
    await settled(second.close);
    await settled(second.close);
    assert.equal(await second.outcome, "dismissed");
    await closed();

    const action = holdAction();
    const running = await open("Running?", { action: { label: "OK", onClick: action.onClick } });
    await click(buttonNamed("OK"));
    await settled(running.close);
    await closed();
    assert.equal(await peek(running), "pending");
    await settled(() => action.release());
    assert.equal(await running.outcome, "confirmed");
  });

  test("confirms at once without an action to run", async (t) => {
    await mountDialog(t);
    const handle = await open("Allow?", { action: { label: "Allow" } });
    await click(buttonNamed("Allow"));
    assert.equal(await handle.outcome, "confirmed");
    await closed();
  });
});
