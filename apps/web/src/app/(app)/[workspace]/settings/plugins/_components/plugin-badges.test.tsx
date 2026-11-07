import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { renderToString } from "react-dom/server";

import type { PluginState } from "@repo/contract/plugin/plugin-schema";

import { PluginStateBadge } from "./plugin-badges";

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
