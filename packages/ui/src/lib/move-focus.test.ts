import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { createMoveFocus } from "./move-focus.ts";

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
  test("goes to the moved thing's menu where it mounts, once", () => {
    const moveFocus = createMoveFocus();
    const landed = menu();
    moveFocus.follow("related");
    moveFocus.mounted("related", landed);
    moveFocus.mounted("related", landed);
    assert.equal(landed.focused.length, 1);
  });

  test("stays put for everything else that mounts", () => {
    const moveFocus = createMoveFocus();
    const other = menu();
    moveFocus.follow("related");
    moveFocus.mounted("fields", other);
    assert.equal(other.focused.length, 0);
  });

  test("follows no more once the move settled without mounting it", () => {
    const moveFocus = createMoveFocus();
    const later = menu();
    moveFocus.follow("related");
    moveFocus.settled();
    moveFocus.mounted("related", later);
    assert.equal(later.focused.length, 0);
  });

  test("goes where the follow said instead, when the thing isn't shown where it went", () => {
    const moveFocus = createMoveFocus();
    const instead = menu();
    const later = menu();
    moveFocus.follow("acme", () => instead);
    moveFocus.notShown("acme");
    moveFocus.notShown("acme");
    assert.equal(instead.focused.length, 1);

    moveFocus.mounted("acme", later);
    assert.equal(later.focused.length, 0, "showing it later takes no focus");
  });

  test("leaves focus alone for a thing not shown that nothing followed", () => {
    const moveFocus = createMoveFocus();
    const instead = menu();
    moveFocus.follow("acme", () => instead);
    moveFocus.notShown("globex");
    assert.equal(instead.focused.length, 0);
  });
});
