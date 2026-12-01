import "@repo/ui/test/browser";

import assert from "node:assert/strict";

import { Toaster } from "@repo/ui/components/sonner";
import { buttonNamed, click, mount, settled } from "@repo/ui/test/client-render";
import { createElement } from "react";
import { toast } from "sonner";
import { describe, test } from "vitest";

import { toastUndo } from "./use-undo.ts";

describe("undo toast", () => {
  test("offers Undo for every entry the write logged, at once", async (t) => {
    const toaster = await mount(createElement(Toaster));
    t.onTestFinished(toaster.unmount);
    const undone: string[][] = [];
    await settled(() => {
      toastUndo("Saved", ["a", "b"], (ids) => {
        undone.push(ids);
      });
    });
    const shown = toast.getHistory().at(-1);
    assert.ok(shown && "type" in shown);
    assert.equal(shown.type, "success");
    assert.equal(shown.title, "Saved");
    await click(buttonNamed("Undo", toaster.container));
    assert.deepEqual(undone, [["a", "b"]]);
  });

  test("toasts nothing when the write logged nothing", () => {
    const before = toast.getHistory().length;
    toastUndo("Saved", [], () => assert.fail("nothing to undo"));
    assert.equal(toast.getHistory().length, before);
  });
});
