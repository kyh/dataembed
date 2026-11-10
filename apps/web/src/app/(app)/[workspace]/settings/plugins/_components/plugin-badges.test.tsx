import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { renderToString } from "react-dom/server";

import type { PluginState } from "@repo/contract/plugin/plugin-schema";
import type { WorkspacePluginVersion } from "@repo/contract/plugin/workspace-plugin-schema";

import { PluginStateBadge, PluginStateNote, WorkspacePluginVersionBadge } from "./plugin-badges";

const labelOf = (state: PluginState) =>
  renderToString(<PluginStateBadge state={state} />).replaceAll(/<[^>]*>/gu, "");

describe("PluginStateBadge", () => {
  test("names on, off and something to set up", () => {
    assert.equal(labelOf("needs_configuration"), "Needs configuration");
    assert.equal(labelOf("enabled"), "Ready");
    assert.equal(labelOf("disabled"), "Off");
  });
});

const versionOf = (version: WorkspacePluginVersion) =>
  renderToString(<WorkspacePluginVersionBadge version={version} />).replaceAll(/<[^>]*>/gu, "");

describe("WorkspacePluginVersionBadge", () => {
  test("names everyone's version, the reader's alone, and theirs over everyone's", () => {
    assert.equal(versionOf("everyone"), "Everyone");
    assert.equal(versionOf("mine"), "Just me");
    assert.equal(versionOf("mine_over_everyone"), "Changed for me");
  });
});

const NO_AI = "AI isn't available on this deployment yet.";

const noteOf = (state: PluginState, message: string | null) =>
  renderToString(<PluginStateNote message={message} state={state} />)
    .replaceAll(/<[^>]*>/gu, "")
    .replaceAll("&#x27;", "'");

describe("PluginStateNote", () => {
  test("says why something needs setting up", () => {
    assert.equal(noteOf("needs_configuration", NO_AI), NO_AI);
  });

  test("says nothing of a plugin that's ready or off, or with no reason to give", () => {
    assert.equal(noteOf("enabled", NO_AI), "");
    assert.equal(noteOf("disabled", NO_AI), "");
    assert.equal(noteOf("needs_configuration", null), "");
  });
});
