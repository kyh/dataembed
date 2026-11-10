import "@/testing/browser";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { YoursMarker } from "@/components/records/view-toolbar";

import { JustMeChip } from "./customized-chip";

const ignore = () => {};

const disabledButtons = (markup: string) =>
  markup.match(/<button[^>]*\sdisabled=""/gu)?.length ?? 0;

describe("winning-layer markers", () => {
  test("the Just-me chip offers Save for everyone only to whoever may", () => {
    const admins = renderToStaticMarkup(<JustMeChip onReset={ignore} onSaveForEveryone={ignore} />);
    assert.match(admins, /Just me/u);
    assert.match(admins, /Save for everyone/u);
    assert.match(admins, /Reset/u);
    const members = renderToStaticMarkup(<JustMeChip onReset={ignore} />);
    assert.doesNotMatch(members, /Save for everyone/u);
    assert.match(members, /Reset/u);
    const named = renderToStaticMarkup(<JustMeChip label="Changed for me" onReset={ignore} />);
    assert.match(named, /Changed for me/u);
    assert.doesNotMatch(named, /Just me/u);
  });

  test("the Just-me chip holds its buttons while a change saves", () => {
    const pending = renderToStaticMarkup(
      <JustMeChip onReset={ignore} onSaveForEveryone={ignore} pending />,
    );
    assert.equal(disabledButtons(pending), 2);
    const idle = renderToStaticMarkup(<JustMeChip onReset={ignore} onSaveForEveryone={ignore} />);
    assert.equal(disabledButtons(idle), 0);
  });

  test("a Yours marker names the part it resets", () => {
    const marker = renderToStaticMarkup(<YoursMarker part="filter" onReset={ignore} />);
    assert.match(marker, /Yours/u);
    assert.match(marker, /aria-label="Reset the filter to everyone&#x27;s"/u);
  });
});
