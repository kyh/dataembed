import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { renderToString } from "react-dom/server";

import { AI_SETTINGS_LOCATION } from "@repo/contract/ai/ai-schema";
import { ASK_ADMIN_FOR_AI, COPILOT_UNREACHABLE_MESSAGE } from "@repo/contract/ai/ai-setup-copy";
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

const noteOf = (state: PluginState, message: string | null, mayChangeAi = true) =>
  renderToString(<PluginStateNote mayChangeAi={mayChangeAi} message={message} state={state} />)
    .replaceAll(/<[^>]*>/gu, "")
    .replaceAll("&#x27;", "'");

describe("PluginStateNote", () => {
  test("says why, for something to set up and for something that isn't working", () => {
    assert.equal(noteOf("needs_configuration", "Add a key."), "Add a key.");
    assert.equal(noteOf("unavailable", COPILOT_UNREACHABLE_MESSAGE), COPILOT_UNREACHABLE_MESSAGE);
  });

  test("asks a member to go to an admin instead of the AI settings", () => {
    const message = `Add your key in ${AI_SETTINGS_LOCATION}.`;
    assert.equal(noteOf("needs_configuration", message, false), ASK_ADMIN_FOR_AI);
  });

  test("says nothing of a plugin that's ready or off, or with no reason to give", () => {
    assert.equal(noteOf("enabled", COPILOT_UNREACHABLE_MESSAGE), "");
    assert.equal(noteOf("disabled", COPILOT_UNREACHABLE_MESSAGE), "");
    assert.equal(noteOf("unavailable", null), "");
  });
});
