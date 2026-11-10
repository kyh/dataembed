import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";

import { alertDialog } from "./alert-dialog";
import type { AlertHandle, AlertOptions } from "./alert-dialog";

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

/** Opens a dialog the test's end closes, so the shared store starts every test closed. */
const open = (t: TestContext, title: string, options: AlertOptions): AlertHandle => {
  const handle = alertDialog.open(title, options);
  t.after(handle.close);
  return handle;
};

const asking = () => {
  const view = alertDialog.getSnapshot();
  assert.ok(view.kind === "asking", `expected an asking dialog, got ${view.kind}`);
  return view;
};

/** The outcome if it has settled, else `pending`. */
const peek = (handle: AlertHandle) => Promise.race([handle.outcome, setImmediate("pending")]);

describe("alertDialog", () => {
  test("runs a confirmed action once, showing it running, then closes confirmed", async (t) => {
    const action = holdAction();
    const handle = open(t, "Delete it?", { action: { label: "Delete", onClick: action.onClick } });
    const view = asking();
    view.confirm();
    assert.equal(alertDialog.getSnapshot().kind, "running");
    view.confirm();
    view.cancel();
    assert.equal(action.runs(), 1);
    assert.equal(alertDialog.getSnapshot().kind, "running");

    action.release();
    assert.equal(await handle.outcome, "confirmed");
    const closed = alertDialog.getSnapshot();
    assert.ok(closed.kind === "closed");
    assert.equal(closed.last?.title, "Delete it?");
  });

  test("closes failed when the action throws or rejects, and never rejects", async (t) => {
    const throwing = open(t, "Now?", {
      action: {
        label: "Go",
        onClick: () => {
          throw new Error("refused");
        },
      },
    });
    asking().confirm();
    assert.equal(await throwing.outcome, "failed");
    assert.equal(alertDialog.getSnapshot().kind, "closed");

    const action = holdAction();
    const rejecting = open(t, "Later?", { action: { label: "Go", onClick: action.onClick } });
    asking().confirm();
    action.release(new Error("refused"));
    assert.equal(await rejecting.outcome, "failed");
    assert.equal(alertDialog.getSnapshot().kind, "closed");
  });

  test("resolves dismissed on cancel", async (t) => {
    const handle = open(t, "Leave?", { action: { label: "Leave" } });
    asking().cancel();
    assert.equal(await handle.outcome, "dismissed");
    assert.equal(alertDialog.getSnapshot().kind, "closed");
  });

  test("dismisses an asking dialog another opens over", async (t) => {
    const first = open(t, "First?", { action: { label: "OK" } });
    open(t, "Second?", { action: { label: "OK" } });
    assert.equal(await first.outcome, "dismissed");
    assert.equal(asking().prompt.title, "Second?");
  });

  test("leaves a dialog opened over a running one asking when the first action ends", async (t) => {
    const action = holdAction();
    const first = open(t, "First?", { action: { label: "OK", onClick: action.onClick } });
    asking().confirm();
    open(t, "Second?", { action: { label: "OK" } });
    action.release();
    assert.equal(await first.outcome, "confirmed");
    assert.equal(asking().prompt.title, "Second?");
  });

  test("closes only its own dialog, and mid-action waits for the action", async (t) => {
    const first = open(t, "First?", { action: { label: "OK" } });
    const second = open(t, "Second?", { action: { label: "OK" } });
    first.close();
    assert.equal(asking().prompt.title, "Second?");
    second.close();
    second.close();
    assert.equal(await second.outcome, "dismissed");
    assert.equal(alertDialog.getSnapshot().kind, "closed");

    const action = holdAction();
    const running = open(t, "Running?", { action: { label: "OK", onClick: action.onClick } });
    asking().confirm();
    running.close();
    assert.equal(alertDialog.getSnapshot().kind, "closed");
    assert.equal(await peek(running), "pending");
    action.release();
    assert.equal(await running.outcome, "confirmed");
  });

  test("confirms at once, never running, without an action to run", async (t) => {
    const kinds: string[] = [];
    t.after(alertDialog.subscribe(() => kinds.push(alertDialog.getSnapshot().kind)));
    const handle = open(t, "Allow?", { action: { label: "Allow" } });
    asking().confirm();
    assert.equal(await handle.outcome, "confirmed");
    assert.deepEqual(kinds, ["asking", "closed"]);
  });

  test("returns the same snapshot until the dialog changes, and emits nothing for a no-op", (t) => {
    const closed = alertDialog.getSnapshot();
    assert.equal(alertDialog.getSnapshot(), closed);
    const replaced = open(t, "First?", { action: { label: "OK" } });
    open(t, "Second?", { action: { label: "OK" } });
    const view = alertDialog.getSnapshot();
    assert.notEqual(view, closed);

    let emitted = 0;
    t.after(
      alertDialog.subscribe(() => {
        emitted += 1;
      }),
    );
    replaced.close();
    assert.equal(alertDialog.getSnapshot(), view);
    assert.equal(emitted, 0);
  });
});
