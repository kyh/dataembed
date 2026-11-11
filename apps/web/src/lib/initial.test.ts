import assert from "node:assert/strict";
import { test } from "node:test";

import { initialOf } from "./initial";

test("an emoji is kept whole, not split into a lone surrogate", () => {
  assert.equal(initialOf("🚀 Rocket Team"), "🚀");
  assert.equal(initialOf("🇯🇵"), "🇯🇵");
  assert.equal(initialOf("🇯🇵 Tokyo"), "🇯🇵");
  assert.equal(initialOf("❤️ x"), "❤️");
  assert.equal(initialOf("👩‍💻 Dev"), "👩‍💻");
  assert.equal(initialOf("👍🏽 Team"), "👍🏽");
});

test("a letter keeps its accents and is upper-cased", () => {
  assert.equal(initialOf("élan"), "É");
  // "e" followed by a combining acute accent.
  assert.equal(initialOf("élan"), "É");
  assert.equal(initialOf("ápple"), "Á");
  assert.equal(initialOf("acme"), "A");
});

test("a letter whose capital is two letters stays as it is", () => {
  assert.equal(initialOf("ßx"), "ß");
  assert.equal(initialOf("ﬁx"), "ﬁ");
});

test("a consonant keeps its virama, by the same rule everywhere", () => {
  assert.equal(initialOf("क्षेत्र"), "क्");
});

test("leading whitespace is skipped and empty text has no initial", () => {
  assert.equal(initialOf("  bob"), "B");
  assert.equal(initialOf(""), "");
  assert.equal(initialOf("   "), "");
});
