import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  CANCEL,
  COMMIT,
  getEditEndForClose,
  getEditEndForKey,
  getEditEndForTab,
} from "./data-grid-edit.ts";
import type { EditEnd, EditorEnter } from "./data-grid-edit.ts";

const key = (
  name: string,
  modifiers: {
    ctrlKey?: boolean;
    isComposing?: boolean;
    metaKey?: boolean;
    shiftKey?: boolean;
  } = {},
) => ({
  ctrlKey: false,
  isComposing: false,
  key: name,
  metaKey: false,
  shiftKey: false,
  ...modifiers,
});

describe("getEditEndForKey", () => {
  const cases: [string, ReturnType<typeof key>, EditorEnter, EditEnd | null][] = [
    ["Escape cancels", key("Escape"), "commit-down", CANCEL],
    ["Tab commits and moves right", key("Tab"), "commit-down", { kind: "commit", move: "tab" }],
    [
      "Shift+Tab commits and moves left",
      key("Tab", { shiftKey: true }),
      "mod-commit",
      { kind: "commit", move: "shift+tab" },
    ],
    ["Enter commits in place", key("Enter"), "commit", COMMIT],
    ["Enter commits and moves down", key("Enter"), "commit-down", { kind: "commit", move: "down" }],
    ["plain Enter is a newline in a mod-commit editor", key("Enter"), "mod-commit", null],
    [
      "Ctrl+Enter commits a mod-commit editor",
      key("Enter", { ctrlKey: true }),
      "mod-commit",
      COMMIT,
    ],
    [
      "Cmd+Enter commits a mod-commit editor",
      key("Enter", { metaKey: true }),
      "mod-commit",
      COMMIT,
    ],
    ["a typed character is the editor's", key("a"), "commit-down", null],
    ["Enter while an IME composes", key("Enter", { isComposing: true }), "commit-down", null],
    ["Escape while an IME composes", key("Escape", { isComposing: true }), "commit-down", null],
  ];

  for (const [name, event, enter, expected] of cases) {
    it(name, () => {
      assert.deepEqual(getEditEndForKey(event, enter), expected);
    });
  }
});

describe("getEditEndForTab", () => {
  it("leaves Enter and Escape to the popover, and Tab to a composing IME", () => {
    assert.equal(getEditEndForTab(key("Enter")), null);
    assert.equal(getEditEndForTab(key("Escape")), null);
    assert.equal(getEditEndForTab(key("Tab", { isComposing: true })), null);
  });
});

describe("getEditEndForClose", () => {
  it("cancels on Escape and commits on any other close", () => {
    assert.deepEqual(getEditEndForClose("escape-key"), CANCEL);

    for (const reason of ["outside-press", "focus-out", "item-press", "trigger-press"]) {
      assert.deepEqual(getEditEndForClose(reason), COMMIT, reason);
    }
  });
});
