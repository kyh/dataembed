import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { renderToString } from "react-dom/server";

import type { PluginState } from "@repo/contract/plugin/plugin-schema";

import { PluginStateBadge, PluginStateNote } from "./plugin-badges";

const labelOf = (state: PluginState) =>
  renderToString(<PluginStateBadge state={state} />).replaceAll(/<[^>]*>/gu, "");

describe("PluginStateBadge", () => {
  test("tells something to set up apart from something that isn't working", () => {
    assert.equal(labelOf("needs_configuration"), "Needs configuration");
    assert.equal(labelOf("unavailable"), "Unavailable");
  });

  test("names on and off", () => {
    assert.equal(labelOf("enabled"), "Ready");
    assert.equal(labelOf("disabled"), "Off");
  });
});

const UNREACHABLE = "The service can't be reached right now. Try again in a moment.";

const noteOf = (state: PluginState, message: string | null) =>
  renderToString(<PluginStateNote message={message} state={state} />)
    .replaceAll(/<[^>]*>/gu, "")
    .replaceAll("&#x27;", "'");

describe("PluginStateNote", () => {
  test("says why, for something to set up and for something that isn't working", () => {
    assert.equal(noteOf("needs_configuration", "Add a key."), "Add a key.");
    assert.equal(noteOf("unavailable", UNREACHABLE), UNREACHABLE);
  });

  test("says nothing of a plugin that's ready or off, or with no reason to give", () => {
    assert.equal(noteOf("enabled", UNREACHABLE), "");
    assert.equal(noteOf("disabled", UNREACHABLE), "");
    assert.equal(noteOf("unavailable", null), "");
  });
});
