import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { createMoveFocus } from "./move-focus";

const menu = () => {
  const focused: string[] = [];
  return {
    focus: () => {
      focused.push("focused");
    },
    focused,
  };
};

describe("focus after Move to", () => {
  test("goes to the moved section's menu in its new slot, once", () => {
    const moveFocus = createMoveFocus();
    const landed = menu();
    moveFocus.follow("core-record/related");
    moveFocus.frameMounted("core-record/related", landed);
    moveFocus.frameMounted("core-record/related", landed);
    assert.equal(landed.focused.length, 1);
  });

  test("stays put for every other section that mounts", () => {
    const moveFocus = createMoveFocus();
    const other = menu();
    moveFocus.follow("core-record/related");
    moveFocus.frameMounted("core-record/fields", other);
    assert.equal(other.focused.length, 0);
  });

  test("takes no focus from a frame that mounts after the page showed the change", () => {
    const moveFocus = createMoveFocus();
    const later = menu();
    moveFocus.follow("core-record/related");
    moveFocus.settled();
    moveFocus.frameMounted("core-record/related", later);
    assert.equal(later.focused.length, 0);
  });
});
