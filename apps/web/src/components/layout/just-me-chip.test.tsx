import "@repo/ui/test/browser";

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { renderToStaticMarkup } from "react-dom/server";

import { JustMeChip } from "./just-me-chip";

const ignore = () => {};

const disabledButtons = (markup: string) =>
  markup.match(/<button[^>]*\sdisabled=""/gu)?.length ?? 0;

describe("winning-layer markers", () => {
  test("the Just-me chip holds its buttons while a change saves", () => {
    const pending = renderToStaticMarkup(
      <JustMeChip onReset={ignore} onSaveForEveryone={ignore} pending />,
    );

    assert.equal(disabledButtons(pending), 2);
    const idle = renderToStaticMarkup(<JustMeChip onReset={ignore} onSaveForEveryone={ignore} />);
    assert.equal(disabledButtons(idle), 0);
  });
});
