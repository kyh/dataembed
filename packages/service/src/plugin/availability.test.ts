import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { PluginStatus } from "@repo/contract/plugin/plugin-schema";

import { pluginRefusal, pluginStatusOf } from "./availability.ts";

const NO_AI = "AI isn't available here.";
const core = { tier: "core" } as const;
const plain = { tier: "default" } as const;
const ai = { requiresAi: true, tier: "default" } as const;

describe("pluginStatusOf", () => {
  test("core is on whatever is stored", () => {
    assert.deepEqual(pluginStatusOf(core, false, null), { byDefault: true, state: "enabled" });
  });

  test("a default plugin follows its tier until an admin chooses", () => {
    assert.deepEqual(pluginStatusOf(plain, null, null), { byDefault: true, state: "enabled" });
    assert.deepEqual(pluginStatusOf(plain, true, null), { byDefault: false, state: "enabled" });
    assert.deepEqual(pluginStatusOf(plain, false, null), { state: "disabled" });
  });

  test("one that needs AI says why while AI is off, but only once it's on", () => {
    assert.deepEqual(pluginStatusOf(ai, null, NO_AI), {
      byDefault: true,
      reason: NO_AI,
      state: "needs_configuration",
    });
    assert.deepEqual(pluginStatusOf(ai, true, NO_AI), {
      byDefault: false,
      reason: NO_AI,
      state: "needs_configuration",
    });
    assert.deepEqual(pluginStatusOf(ai, false, NO_AI), { state: "disabled" });
    assert.deepEqual(pluginStatusOf(ai, null, null), { byDefault: true, state: "enabled" });
  });
});

describe("pluginRefusal", () => {
  const kanban = { id: "kanban", name: "Board views" };
  const off: PluginStatus = { state: "disabled" };
  const unready: PluginStatus = { byDefault: true, reason: NO_AI, state: "needs_configuration" };
  const ready: PluginStatus = { byDefault: true, state: "enabled" };

  const OFF =
    "The Board views plugin (kanban) is turned off in this workspace: an admin can turn it on in Settings → Plugins.";

  test("off refuses everything, naming the plugin and its id", () => {
    assert.equal(pluginRefusal(kanban, off, "on"), OFF);
    assert.equal(pluginRefusal(kanban, off, "ready"), OFF);
  });

  test("on but unready refuses only what needs it ready, with the reason alone", () => {
    assert.equal(pluginRefusal(kanban, unready, "on"), null);
    assert.equal(pluginRefusal(kanban, unready, "ready"), NO_AI);
  });

  test("ready refuses nothing", () => {
    assert.equal(pluginRefusal(kanban, ready, "on"), null);
    assert.equal(pluginRefusal(kanban, ready, "ready"), null);
  });
});
