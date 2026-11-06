import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { claimEditMode, releaseEditMode } from "./edit-mode-store";

describe("edit mode", () => {
  test("one editor at a time: the sidebar's can't start while the page's edits", () => {
    assert.equal(claimEditMode("home"), true);
    assert.equal(claimEditMode("home"), true, "the holder may claim again");
    assert.equal(claimEditMode("sidebar"), false);
    releaseEditMode("sidebar");
    assert.equal(claimEditMode("sidebar"), false, "only the holder releases");
    releaseEditMode("home");
    assert.equal(claimEditMode("sidebar"), true);
    assert.equal(claimEditMode("home"), false);
    releaseEditMode("sidebar");
  });
});
