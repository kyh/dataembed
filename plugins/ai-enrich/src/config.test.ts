import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { makeAttribute } from "@repo/plugin-sdk/testing";

import {
  AI_ATTRIBUTE_TYPE,
  CONFIG_MESSAGES,
  DEFAULT_CONFIG,
  aiConfigOf,
  aiConfigSchema,
  readConfigDraft,
  validateConfigDraft,
  withConfigChange,
} from "./config";
import { manifest } from "./manifest";
import { makeAiAttribute } from "./testing/fixtures";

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

describe("validateConfigDraft", () => {
  it("asks for a prompt when it is missing, empty or blank", () => {
    assert.equal(validateConfigDraft({}), "Write a prompt.");
    assert.equal(validateConfigDraft({ prompt: "" }), "Write a prompt.");
    assert.equal(
      validateConfigDraft({ outputType: "verdict", prompt: "  \n " }),
      "Write a prompt.",
    );
  });

  it("accepts a valid config", () => {
    assert.equal(validateConfigDraft({ prompt: "What do they sell?" }), null);
    assert.equal(validateConfigDraft({ ...DEFAULT_CONFIG, prompt: "Summarize {{name}}" }), null);
    assert.equal(
      validateConfigDraft({
        options: ["Seed", "Series A"],
        outputType: "select",
        prompt: "Stage?",
      }),
      null,
    );
  });

  it("explains the config schema's other rules", () => {
    assert.equal(
      validateConfigDraft({ outputType: "select", prompt: "Stage?" }),
      CONFIG_MESSAGES.noOptions,
    );
    assert.equal(
      validateConfigDraft({ options: ["A", "A"], outputType: "select", prompt: "Stage?" }),
      CONFIG_MESSAGES.duplicateOptions,
    );
    assert.equal(validateConfigDraft({ prompt: "x".repeat(4001) }), CONFIG_MESSAGES.promptTooLong);
    // The prompt comes first when several things are wrong.
    assert.equal(validateConfigDraft({ outputType: "image", prompt: "" }), "Write a prompt.");
    assert.notEqual(validateConfigDraft({ outputType: "image", prompt: "x" }), null);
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
    assert.deepEqual(
      manifest.contributes.fieldTypes.map((type) => [type.id, type.cellAction, type.storage]),
      [["ai", "run-cells", "overlay"]],
    );
  });
});

describe("withConfigChange", () => {
  it("merges a change into the draft's plugin config and keeps the rest of the config", () => {
    assert.deepEqual(withConfigChange({}, { prompt: "Sum up {{name}}" }), {
      plugin: { ...DEFAULT_CONFIG, prompt: "Sum up {{name}}" },
    });
    const draft = { currency: "EUR", plugin: { ...DEFAULT_CONFIG, prompt: "Stage?" } };
    assert.deepEqual(withConfigChange(draft, { options: ["Won"], outputType: "select" }), {
      currency: "EUR",
      plugin: { ...DEFAULT_CONFIG, options: ["Won"], outputType: "select", prompt: "Stage?" },
    });
  });
});
