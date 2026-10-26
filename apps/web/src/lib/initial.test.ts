import assert from "node:assert/strict";
import { test } from "node:test";

import { initialOf } from "./initial";

test("an emoji is kept whole, not split into a lone surrogate", () => {
  assert.equal(initialOf("🚀 Rocket Team"), "🚀");
  assert.equal(initialOf("👩‍💻 Dev"), "👩‍💻");
  assert.equal(initialOf("🇯🇵 Tokyo"), "🇯🇵");
});

test("a letter keeps its accents and is upper-cased", () => {
  assert.equal(initialOf("ápple"), "Á");
  assert.equal(initialOf("éclair"), "É");
  assert.equal(initialOf("acme"), "A");
});

test("leading whitespace is skipped and empty text has no initial", () => {
  assert.equal(initialOf("  bob"), "B");
  assert.equal(initialOf(""), "");
  assert.equal(initialOf("   "), "");
});
