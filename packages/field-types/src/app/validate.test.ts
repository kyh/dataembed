import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { optionsConfig } from "../config.ts";
import { validateOptionsConfig, validatePartsConfig } from "./validate.ts";

const option = (value: string) => ({ color: "gray" as const, label: value, value });

describe("a draft field's config", () => {
  test("a currency is a three-letter code", () => {
    assert.equal(validatePartsConfig({ currency: "EUR" }), null);
    assert.equal(validatePartsConfig({}), null);
    assert.equal(
      validatePartsConfig({ currency: "EU" }),
      "Use a three-letter currency code like USD.",
    );
  });

  test("a rating's maximum is a whole number from 1 to 10", () => {
    assert.equal(validatePartsConfig({ max: 7 }), null);
    assert.equal(
      validatePartsConfig({ max: 11 }),
      "The maximum rating is a whole number from 1 to 10.",
    );
    assert.equal(
      validatePartsConfig({ max: 2.5 }),
      "The maximum rating is a whole number from 1 to 10.",
    );
  });

  test("each option is named once, refused in the words the server uses", () => {
    const twice = { options: [option("a"), option("a")] };
    assert.equal(validateOptionsConfig({ options: [option("a"), option("b")] }), null);
    assert.equal(
      validateOptionsConfig(twice),
      "Each option needs a different name (its stored value).",
    );
    assert.equal(
      optionsConfig.safeParse(twice).error?.issues[0]?.message,
      validateOptionsConfig(twice),
    );
    assert.equal(validateOptionsConfig({}), null);
  });
});
