import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { sidebarDisplayOf } from "./sidebar-display.ts";

describe("sidebar display", () => {
  test("shown, it draws its sections; hidden, nothing", () => {
    assert.equal(sidebarDisplayOf({ collapsed: false, editing: false }), "sections");
    assert.equal(sidebarDisplayOf({ collapsed: true, editing: false }), "hidden");
  });

  test("editing draws the editor, hidden or not", () => {
    assert.equal(sidebarDisplayOf({ collapsed: false, editing: true }), "editor");
    assert.equal(sidebarDisplayOf({ collapsed: true, editing: true }), "editor");
  });
});
