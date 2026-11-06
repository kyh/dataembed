import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import { z } from "zod";

import { applySettingsUpdate, effectiveSettings, settingsJsonSchema } from "./plugin-settings";

/**
 * What a plugin reads as `ctx.settings`: every key of its schema, a stored value only while it
 * fits, key by key. Plugins rely on this and don't re-check their settings.
 */
const manifest = definePluginManifest({
  category: "data",
  description: "Declares a few settings.",
  icon: "settings",
  id: "settings-kit",
  name: "Settings kit",
  settings: z.object({
    limit: z.number().int().min(1).max(100).default(25).meta({ title: "Limit" }),
    mode: z.enum(["fast", "slow"]).default("fast").meta({ title: "Mode" }),
    note: z
      .string()
      .max(5)
      .optional()
      .meta({ examples: ["hi"], title: "Note" }),
  }),
  tier: "default",
});

describe("effectiveSettings", () => {
  test("gives every setting its default, leaving an optional one out", () => {
    assert.deepEqual(effectiveSettings(manifest, {}), { limit: 25, mode: "fast" });
  });

  test("reads stored values that fit", () => {
    assert.deepEqual(effectiveSettings(manifest, { limit: 60, mode: "slow", note: "hi" }), {
      limit: 60,
      mode: "slow",
      note: "hi",
    });
  });

  test("falls back key by key, keeping the other keys", () => {
    for (const limit of [0, 500, 2.5, "lots", null]) {
      assert.deepEqual(
        effectiveSettings(manifest, { limit, mode: "slow" }),
        { limit: 25, mode: "slow" },
        String(limit),
      );
    }
    assert.deepEqual(
      effectiveSettings(manifest, { mode: "warp", note: "too long", removed: true }),
      { limit: 25, mode: "fast" },
    );
  });
});

describe("applySettingsUpdate", () => {
  test("keeps what fits, resets on null, and stores only declared keys", () => {
    assert.deepEqual(
      applySettingsUpdate(manifest, { limit: 60, removed: 1 }, { mode: "slow", note: null }),
      { limit: 60, mode: "slow" },
    );
    assert.deepEqual(applySettingsUpdate(manifest, { limit: 60 }, { limit: null }), {});
  });

  test("refuses an undeclared key, and a value that doesn't fit by the setting's title", () => {
    assert.throws(() => applySettingsUpdate(manifest, {}, { color: "red" }), {
      code: "BAD_REQUEST",
      message: 'Settings kit has no setting "color".',
    });
    assert.throws(() => applySettingsUpdate(manifest, {}, { limit: 2.5 }), {
      code: "BAD_REQUEST",
      message: /^Limit: /u,
    });
  });
});

describe("settingsJsonSchema", () => {
  test("is the input side, with titles and examples, converted once", () => {
    const schema = settingsJsonSchema(manifest.settings);
    assert.equal(schema, settingsJsonSchema(manifest.settings));
    assert.equal(Object.hasOwn(schema, "required"), false, "every setting is optional to send");
    assert.deepEqual(
      z
        .object({
          properties: z.object({ note: z.object({ examples: z.array(z.string()) }).loose() }),
        })
        .parse(schema).properties.note.examples,
      ["hi"],
    );
  });
});
