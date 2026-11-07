import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { JsonValue } from "@repo/contract/crm/value-schema";

import type { AiConfig } from "./config";
import { DEFAULT_CONFIG } from "./config";
import {
  buildOutputSchema,
  coerceOutputValue,
  isUnfitAnswer,
  storedAiValueSchema,
} from "./output";

const configFor = (outputType: AiConfig["outputType"], options: string[] = []): AiConfig => ({
  ...DEFAULT_CONFIG,
  options,
  outputType,
  prompt: "Describe it",
});

describe("buildOutputSchema", () => {
  it("asks for value, evidence and reasoning, all required", () => {
    const schema = buildOutputSchema(configFor("number"));
    assert.deepEqual(schema.parse({ evidence: null, reasoning: "Stated", value: 3 }), {
      evidence: null,
      reasoning: "Stated",
      value: 3,
    });
    assert.equal(schema.safeParse({ reasoning: "x", value: 3 }).success, false);
    assert.equal(schema.safeParse({ evidence: null, reasoning: "x", value: "3" }).success, false);
  });

  it("constrains selects to their options and allows null", () => {
    const schema = buildOutputSchema(configFor("select", ["Seed", "Series A"]));
    assert.equal(schema.safeParse({ evidence: null, reasoning: "", value: "Seed" }).success, true);
    assert.equal(schema.safeParse({ evidence: null, reasoning: "", value: null }).success, true);
    assert.equal(schema.safeParse({ evidence: null, reasoning: "", value: "IPO" }).success, false);
  });

  it("requires a verdict instead of null", () => {
    const schema = buildOutputSchema(configFor("verdict"));
    assert.equal(
      schema.safeParse({ evidence: "q", reasoning: "", value: "partial" }).success,
      true,
    );
    assert.equal(schema.safeParse({ evidence: null, reasoning: "", value: null }).success, false);
  });
});

describe("coerceOutputValue", () => {
  it("trims text and turns blanks into null", () => {
    assert.equal(coerceOutputValue(configFor("text"), "  Widgets  "), "Widgets");
    assert.equal(coerceOutputValue(configFor("text"), ""), null);
    assert.equal(coerceOutputValue(configFor("text"), null), null);
  });

  it("reads numbers, including numeric strings", () => {
    assert.equal(coerceOutputValue(configFor("number"), 42), 42);
    assert.equal(coerceOutputValue(configFor("number"), " 1,500 "), 1500);
    assert.equal(coerceOutputValue(configFor("number"), "many"), null);
  });

  it("normalizes URLs and rejects other schemes", () => {
    assert.equal(coerceOutputValue(configFor("url"), "acme.com/about"), "https://acme.com/about");
    assert.equal(coerceOutputValue(configFor("url"), "https://acme.com"), "https://acme.com/");
    assert.equal(coerceOutputValue(configFor("url"), "ftp://acme.com"), null);
    assert.equal(coerceOutputValue(configFor("url"), "n/a"), null);
  });

  it("keeps valid dates, taking the date part of timestamps", () => {
    assert.equal(coerceOutputValue(configFor("date"), "2024-02-29"), "2024-02-29");
    assert.equal(coerceOutputValue(configFor("date"), "2024-05-01T10:00:00Z"), "2024-05-01");
    assert.equal(coerceOutputValue(configFor("date"), "2023-02-29"), null);
    assert.equal(coerceOutputValue(configFor("date"), "May 2024"), null);
  });

  it("reads booleans and yes/no", () => {
    assert.equal(coerceOutputValue(configFor("checkbox"), false), false);
    assert.equal(coerceOutputValue(configFor("checkbox"), "YES"), true);
    assert.equal(coerceOutputValue(configFor("checkbox"), "unclear"), null);
  });

  it("maps select answers onto the canonical option", () => {
    const config = configFor("select", ["Seed", "Series A"]);
    assert.equal(coerceOutputValue(config, "series a"), "Series A");
    assert.equal(coerceOutputValue(config, "IPO"), null);
  });

  it("normalizes verdicts and falls back to unknown", () => {
    const config = configFor("verdict");
    assert.equal(coerceOutputValue(config, "match"), "match");
    assert.equal(coerceOutputValue(config, "No Match"), "no_match");
    assert.equal(coerceOutputValue(config, "no-match"), "no_match");
    assert.equal(coerceOutputValue(config, "maybe"), "unknown");
    assert.equal(coerceOutputValue(config, null), "unknown");
  });
});

/** Whether an AI field with `config` stores `value` as written. */
const accepts = (config: AiConfig | null, value: JsonValue) =>
  storedAiValueSchema(config).safeParse(value).success;

describe("isUnfitAnswer", () => {
  it("tells an answer that doesn't read as the type from no answer at all", () => {
    const date = configFor("date");
    assert.equal(isUnfitAnswer(date, "May 2024"), true);
    assert.equal(isUnfitAnswer(configFor("url"), "n/a"), true);
    assert.equal(isUnfitAnswer(date, "2024-05-01"), false);
    assert.equal(isUnfitAnswer(date, null), false);
    assert.equal(isUnfitAnswer(date, "   "), false);
    assert.equal(isUnfitAnswer(configFor("verdict"), "maybe"), false);
  });
});

describe("storedAiValueSchema", () => {
  it("refuses a value that isn't of the field's output type", () => {
    assert.equal(accepts(configFor("number"), 42), true);
    assert.equal(accepts(configFor("number"), "42"), false);
    assert.equal(accepts(configFor("checkbox"), true), true);
    assert.equal(accepts(configFor("checkbox"), "yes"), false);
    assert.equal(accepts(configFor("verdict"), "partial"), true);
    assert.equal(accepts(configFor("verdict"), "maybe"), false);
    assert.equal(accepts(configFor("date"), "2026-02-28"), true);
    assert.equal(accepts(configFor("date"), "2026-02-30"), false);
    assert.equal(accepts(configFor("url"), "https://acme.com/pricing"), true);
    assert.equal(accepts(configFor("url"), "not a url"), false);
    assert.equal(accepts(configFor("text"), "Sells software"), true);
    assert.equal(accepts(configFor("text"), 7), false);
  });

  it("takes only a select's options, and says which", () => {
    const schema = storedAiValueSchema(configFor("select", ["Seed", "Series A"]));
    assert.equal(schema.safeParse("Seed").success, true);
    assert.equal(
      schema.safeParse("Series B").error?.issues[0]?.message,
      "Pick one of: Seed, Series A",
    );
  });

  it("takes every answer that coerces, and nothing coerces to a value it refuses", () => {
    const select = configFor("select", ["Seed"]);
    for (const [config, raw] of [
      [configFor("verdict"), "No match"],
      [configFor("number"), "1,200"],
      [configFor("date"), "2026-01-31T09:30:00Z"],
      [configFor("url"), "acme.com"],
      [select, " seed "],
    ] as const) {
      const value = coerceOutputValue(config, raw);
      assert.notEqual(value, null, `${config.outputType}: ${raw}`);
      assert.ok(value !== null && accepts(config, value), `${config.outputType}: ${raw}`);
    }
    assert.equal(coerceOutputValue(configFor("date"), "On 2026-01-31."), null);
  });

  it("keeps any JSON when the config no longer parses", () => {
    assert.equal(accepts(null, { anything: [1] }), true);
  });
});
