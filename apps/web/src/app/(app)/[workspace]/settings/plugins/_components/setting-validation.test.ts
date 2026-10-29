import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { PluginSettingInfo } from "@repo/contract/plugin/plugin-schema";

import { isIntegerSetting, settingError } from "./setting-validation";

const setting = (overrides: Partial<PluginSettingInfo> & { integer?: boolean }) => ({
  default: 3,
  description: null,
  integer: false,
  key: "queriesPerRun",
  label: "Queries per run",
  max: 8,
  maxLength: null,
  min: 1,
  options: null,
  placeholder: null,
  type: "number" as const,
  value: 3,
  ...overrides,
});

describe("settingError", () => {
  const queries = setting({ integer: true });

  test("accepts a whole number in range, and empty (the default)", () => {
    assert.equal(settingError(queries, 3), null);
    assert.equal(settingError(queries, 1), null);
    assert.equal(settingError(queries, 8), null);
    assert.equal(settingError(queries, null), null);
  });

  test("rejects values out of range or with a fraction", () => {
    for (const value of [9999, 0, -1, 2.5, Number.NaN]) {
      assert.equal(
        settingError(queries, value),
        "Enter a whole number from 1 to 8.",
        String(value),
      );
    }
  });

  test("allows fractions when the setting isn't integer-only", () => {
    const ratio = setting({ max: 1, min: 0 });
    assert.equal(isIntegerSetting(ratio), false);
    assert.equal(settingError(ratio, 0.5), null);
    assert.equal(settingError(ratio, 2), "Enter a number from 0 to 1.");
  });

  test("names a one-sided bound, and ignores other setting types", () => {
    assert.equal(settingError(setting({ max: null }), 0), "Enter a number of at least 1.");
    assert.equal(settingError(setting({ min: null }), 9), "Enter a number of at most 8.");
    assert.equal(settingError(setting({ type: "string", value: "x" }), "anything"), null);
  });
});
