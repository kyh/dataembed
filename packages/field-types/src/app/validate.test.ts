import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { optionsConfig } from "../config.ts";
import { validateOptionsConfig, validatePartsConfig, validateReferenceConfig } from "./validate.ts";

const creating = { creating: true };
const editing = { creating: false };
const option = (value: string) => ({ color: "gray" as const, label: value, value });

describe("a draft field's config", () => {
  test("a currency is a three-letter code", () => {
    assert.equal(validatePartsConfig({ currency: "EUR" }, creating), null);
    assert.equal(validatePartsConfig({}, creating), null);
    assert.equal(
      validatePartsConfig({ currency: "EU" }, creating),
      "Use a three-letter currency code like USD.",
    );
  });

  test("a rating's maximum is a whole number from 1 to 10", () => {
    assert.equal(validatePartsConfig({ max: 7 }, editing), null);
    assert.equal(
      validatePartsConfig({ max: 11 }, editing),
      "The maximum rating is a whole number from 1 to 10.",
    );
    assert.equal(
      validatePartsConfig({ max: 2.5 }, editing),
      "The maximum rating is a whole number from 1 to 10.",
    );
  });

  test("each option is named once, refused in the words the server uses", () => {
    const twice = { options: [option("a"), option("a")] };
    assert.equal(validateOptionsConfig({ options: [option("a"), option("b")] }, creating), null);
    assert.equal(
      validateOptionsConfig(twice, creating),
      "Each option needs a different name (its stored value).",
    );
    assert.equal(
      optionsConfig.safeParse(twice).error?.issues[0]?.message,
      validateOptionsConfig(twice, creating),
    );
    assert.equal(validateOptionsConfig({}, creating), null);
  });

  test("a new reference names its target; an existing one keeps the one it has", () => {
    assert.equal(validateReferenceConfig({}, creating), "Choose the object this field links to.");
    assert.equal(
      validateReferenceConfig({ reference: { targetObject: "companies" } }, creating),
      null,
    );
    assert.equal(validateReferenceConfig({}, editing), null);
  });
});
