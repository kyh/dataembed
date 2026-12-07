import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { changeOf, formatsOf } from "./spec-format.ts";

describe("formatsOf", () => {
  it("writes currency in full and short, the same pair each time", () => {
    const formats = formatsOf("currency", "USD");

    assert.equal(formats.format(1_250_000), "$1,250,000");
    assert.equal(formats.formatTick(1_250_000), "$1.3M");
    assert.equal(formatsOf("currency", "USD"), formats);
  });
});

describe("changeOf", () => {
  it("reads a rise as good unless down is good", () => {
    assert.deepEqual(changeOf(120, 100, "number", undefined), {
      direction: "up",
      text: "+20%",
      tone: "good",
    });
    assert.equal(changeOf(120, 100, "number", "down")?.tone, "bad");
  });

  it("moves a share in points and has nothing against zero or no previous", () => {
    assert.equal(changeOf(0.25, 0.2, "percent", undefined)?.text, "+5 pts");
    assert.equal(changeOf(5, 0, "number", undefined), null);
    assert.equal(changeOf(5, null, "number", undefined), null);
  });
});
