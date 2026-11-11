import "@/testing/browser";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { renderToString } from "react-dom/server";

import type { WorkspacePluginVersion } from "@repo/contract/plugin/workspace-plugin-schema";

import {
  PluginStateBadge,
  PluginStateNote,
  WorkspacePluginVersionBadge,
  workspacePluginVersionLabel,
} from "./plugin-badges";
import type { ShownStatus } from "./plugin-mutations";

const NO_AI = "AI isn't available on this deployment yet.";

const SHOWN = {
  disabled: { state: "disabled" },
  enabled: { byDefault: true, state: "enabled" },
  needsConfiguration: { byDefault: false, reason: NO_AI, state: "needs_configuration" },
  switchingOff: { state: "switching", to: "off" },
  switchingOn: { state: "switching", to: "on" },
} as const satisfies Record<string, ShownStatus>;

const textOf = (html: string) => html.replaceAll(/<[^>]*>/gu, "").replaceAll("&#x27;", "'");

const labelOf = (shown: ShownStatus) => textOf(renderToString(<PluginStateBadge shown={shown} />));

describe("PluginStateBadge", () => {
  test("names on, off, something to set up, and a change on its way", () => {
    assert.equal(labelOf(SHOWN.needsConfiguration), "Needs configuration");
    assert.equal(labelOf(SHOWN.enabled), "Ready");
    assert.equal(labelOf(SHOWN.disabled), "Off");
    assert.equal(labelOf(SHOWN.switchingOn), "Turning on…");
    assert.equal(labelOf(SHOWN.switchingOff), "Turning off…");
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

  test("its label is the one the plugin page's own-version chip reads", () => {
    assert.equal(workspacePluginVersionLabel("mine"), "Just me");
    assert.equal(workspacePluginVersionLabel("mine_over_everyone"), "Changed for me");
  });
});

const noteOf = (shown: ShownStatus) => textOf(renderToString(<PluginStateNote shown={shown} />));

describe("PluginStateNote", () => {
  test("says why something needs setting up", () => {
    assert.equal(noteOf(SHOWN.needsConfiguration), NO_AI);
  });

  test("says nothing of a plugin that's ready, off or switching", () => {
    assert.equal(noteOf(SHOWN.enabled), "");
    assert.equal(noteOf(SHOWN.disabled), "");
    assert.equal(noteOf(SHOWN.switchingOn), "");
    assert.equal(noteOf(SHOWN.switchingOff), "");
  });
});
