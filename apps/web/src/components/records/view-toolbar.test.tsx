import "@/testing/browser";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import type { ViewSaveStatus } from "./use-view-layer";
import { ViewSaveChip } from "./view-toolbar";

const ignore = () => {};

const chip = (status: ViewSaveStatus, mine: readonly string[] = []) =>
  renderToStaticMarkup(
    <ViewSaveChip
      mine={mine}
      status={status}
      onDiscard={ignore}
      onReset={ignore}
      onRetry={ignore}
      onSaveForEveryone={ignore}
    />,
  );

describe("the view's save chip", () => {
  test("shows nothing while the draft is the view's own, saved or on its way", () => {
    assert.equal(chip({ kind: "saved" }), "");
    assert.equal(chip({ kind: "pending" }), "");
  });

  test("shows Just me once the viewer's own layer changes the view", () => {
    assert.match(chip({ kind: "saved" }, ["rowHeight"]), /Just me/u);
    assert.match(chip({ kind: "pending" }, ["rowHeight"]), /Just me/u);
  });

  test("a refused save says Not saved, why, and offers Retry and Discard instead", () => {
    const failed = chip({ kind: "failed", reason: "Network error" }, ["rowHeight"]);
    assert.match(failed, /Not saved/u);
    assert.match(failed, /aria-label="Not saved: Network error"/u);
    assert.match(failed, />Retry</u);
    assert.match(failed, />Discard</u);
    assert.doesNotMatch(failed, /Just me/u);
  });

  test("a retry says it is saving, with nothing to click meanwhile", () => {
    const retrying = chip({ kind: "retrying" }, ["rowHeight"]);
    assert.match(retrying, /Not saved/u);
    assert.match(retrying, /Saving…/u);
    assert.doesNotMatch(retrying, /Retry|Discard|<button/u);
  });
});
