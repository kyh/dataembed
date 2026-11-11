import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { getShortcut } from "./shortcut";

const press = (key: string, modifiers: Partial<Record<"alt" | "ctrl" | "meta" | "shift", true>>) =>
  getShortcut({
    altKey: modifiers.alt === true,
    ctrlKey: modifiers.ctrl === true,
    key,
    metaKey: modifiers.meta === true,
    shiftKey: modifiers.shift === true,
  });

describe("getShortcut", () => {
  test("spells ⌘ and Ctrl alike, modifiers in one order, letters in lower case", () => {
    assert.equal(press("F", { meta: true, shift: true }), "mod+shift+f");
    assert.equal(press("F", { ctrl: true, shift: true }), "mod+shift+f");
    assert.equal(press("f", { alt: true, ctrl: true, shift: true }), "mod+alt+shift+f");
    assert.equal(press("Enter", { shift: true }), "shift+Enter");
    assert.equal(press("Delete", {}), "Delete");
  });
});
