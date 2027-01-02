import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { sidebarDisplayOf } from "./sidebar-display.ts";

describe("sidebar display", () => {
  test("shown, it draws its sections; hidden, nothing", () => {
    assert.equal(sidebarDisplayOf({ collapsed: false, editing: false, framed: true }), "sections");
    assert.equal(sidebarDisplayOf({ collapsed: true, editing: false, framed: true }), "hidden");
  });

  test("the page alone has none, until it's edited", () => {
    assert.equal(sidebarDisplayOf({ collapsed: false, editing: false, framed: false }), "hidden");
    assert.equal(sidebarDisplayOf({ collapsed: false, editing: true, framed: false }), "editor");
  });

  test("editing draws the editor, hidden or not", () => {
    assert.equal(sidebarDisplayOf({ collapsed: false, editing: true, framed: true }), "editor");
    assert.equal(sidebarDisplayOf({ collapsed: true, editing: true, framed: true }), "editor");
  });
});
