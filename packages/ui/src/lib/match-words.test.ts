import assert from "node:assert/strict";
import { test } from "node:test";

import { matchesWords } from "./match-words.ts";

test("every word of the query has to be there, in any order and however it is spaced", () => {
  assert.equal(matchesWords("online  comes", "Comes online"), true);
  assert.equal(matchesWords("cap mw", "Capacity MW"), true);
  assert.equal(matchesWords("comes offline", "Comes online"), false);
});

test("case and accents don't matter", () => {
  assert.equal(matchesWords("SAO", "São Paulo"), true);
  assert.equal(matchesWords("são", "Sao Paulo"), true);
});

test("an empty query matches anything", () => {
  assert.equal(matchesWords("", "Projects"), true);
  assert.equal(matchesWords("  ", "Projects"), true);
});
