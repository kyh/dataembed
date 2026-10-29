import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { definePluginManifest } from "@repo/plugin-sdk/manifest";

import { effectiveSettings } from "./plugin-settings";

/**
 * What a plugin reads as `ctx.settings`: every declared key, a stored value only while it fits its
 * descriptor. Plugins rely on this and don't re-check their settings.
 */
const manifest = definePluginManifest({
  category: "productivity",
  defaultEnabled: true,
  description: "Declares one setting of each kind.",
  icon: "settings",
  id: "settings-kit",
  name: "Settings kit",
  secrets: {},
  settings: {
    limit: { default: 25, integer: true, label: "Limit", max: 100, min: 1, type: "number" },
    mode: {
      default: "fast",
      label: "Mode",
      options: [
        { label: "Fast", value: "fast" },
        { label: "Slow", value: "slow" },
      ],
      type: "select",
    },
    note: { label: "Note", maxLength: 5, type: "string" },
  },
});

describe("effectiveSettings", () => {
  test("gives every declared setting its default, or null without one", () => {
    assert.deepEqual(effectiveSettings(manifest, {}), { limit: 25, mode: "fast", note: null });
  });

  test("reads stored values that fit their descriptor", () => {
    assert.deepEqual(effectiveSettings(manifest, { limit: 60, mode: "slow", note: "hi" }), {
      limit: 60,
      mode: "slow",
      note: "hi",
    });
  });

  test("reads a stored value that no longer fits (the manifest changed) as the default", () => {
    for (const limit of [0, 500, 2.5, "lots", null]) {
      assert.equal(effectiveSettings(manifest, { limit }).limit, 25, String(limit));
    }
    assert.deepEqual(
      effectiveSettings(manifest, { mode: "warp", note: "too long", removed: true }),
      { limit: 25, mode: "fast", note: null },
    );
  });
});
