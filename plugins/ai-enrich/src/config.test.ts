import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  AI_ATTRIBUTE_TYPE,
  DEFAULT_CONFIG,
  aiConfigOf,
  aiConfigSchema,
  readConfigDraft,
} from "./config";
import { manifest } from "./manifest";
import { makeAiAttribute, makeAttribute } from "./testing/fixtures";

describe("aiConfigSchema", () => {
  it("applies defaults to a prompt-only config", () => {
    assert.deepEqual(aiConfigSchema.parse({ prompt: "  What do they sell?  " }), {
      autoRun: false,
      grounding: "none",
      options: [],
      outputType: "text",
      prompt: "What do they sell?",
    });
  });

  it("rejects an empty or oversized prompt", () => {
    assert.equal(aiConfigSchema.safeParse({ prompt: "   " }).success, false);
    assert.equal(aiConfigSchema.safeParse({ prompt: "x".repeat(4001) }).success, false);
  });

  it("requires unique options for selects", () => {
    assert.equal(
      aiConfigSchema.safeParse({ outputType: "select", prompt: "Stage?" }).success,
      false,
    );
    assert.equal(
      aiConfigSchema.safeParse({ options: ["A", "A"], outputType: "select", prompt: "Stage?" })
        .success,
      false,
    );
    assert.equal(
      aiConfigSchema.safeParse({ options: ["A", "B"], outputType: "select", prompt: "Stage?" })
        .success,
      true,
    );
  });

  it("rejects unknown output types and grounding modes", () => {
    assert.equal(aiConfigSchema.safeParse({ outputType: "image", prompt: "x" }).success, false);
    assert.equal(aiConfigSchema.safeParse({ grounding: "search", prompt: "x" }).success, false);
  });
});

describe("aiConfigOf", () => {
  it("returns the parsed config of AI attributes only", () => {
    assert.equal(aiConfigOf(makeAiAttribute("summary", { prompt: "Sum up" }))?.prompt, "Sum up");
    assert.equal(aiConfigOf(makeAiAttribute("broken", { prompt: "" })), null);
    assert.equal(
      aiConfigOf(makeAttribute({ config: { plugin: { prompt: "x" } }, slug: "name" })),
      null,
    );
  });
});

describe("readConfigDraft", () => {
  it("accepts incomplete drafts for editing", () => {
    assert.deepEqual(readConfigDraft({ outputType: "select" }), {
      ...DEFAULT_CONFIG,
      outputType: "select",
    });
  });

  it("falls back to defaults for malformed values", () => {
    assert.deepEqual(readConfigDraft({ outputType: 7 }), DEFAULT_CONFIG);
  });
});

describe("manifest", () => {
  it("namespaces the AI field type under the plugin id", () => {
    assert.equal(manifest.id, "ai-enrich");
    assert.equal(manifest.requiresAi, true);
    assert.equal(AI_ATTRIBUTE_TYPE, "ai-enrich/ai");
  });
});
