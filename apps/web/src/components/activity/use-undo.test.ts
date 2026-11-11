import { click, mount, settled } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createElement } from "react";
import { toast, Toaster } from "@repo/ui/components/sonner";

import { toastUndo } from "./use-undo";

describe("undo toast", () => {
  test("offers Undo for every entry the write logged, at once", async (t) => {
    const toaster = await mount(createElement(Toaster));
    t.after(toaster.unmount);
    const undone: string[][] = [];
    await settled(() => toastUndo("Saved", ["a", "b"], (ids) => undone.push(ids)));
    const shown = toast.getHistory().at(-1);
    assert.ok(shown && "type" in shown);
    assert.equal(shown.type, "success");
    assert.equal(shown.title, "Saved");
    await click(
      [...toaster.container.querySelectorAll("button")].find(
        (button) => button.textContent === "Undo",
      ),
    );
    assert.deepEqual(undone, [["a", "b"]]);
  });

  test("toasts nothing when the write logged nothing", () => {
    const before = toast.getHistory().length;
    toastUndo("Saved", [], () => assert.fail("nothing to undo"));
    assert.equal(toast.getHistory().length, before);
  });
});
