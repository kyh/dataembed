import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { collapseDisplayText, displayName } from "@repo/contract/workspace/display-name";

/**
 * Names are one line without invisible tricks, but whatever a script or an emoji needs to be
 * spelled stays: joiners, variation selectors and tag characters.
 */
describe("collapseDisplayText", () => {
  test("keeps the joiners scripts and emoji sequences are spelled with", () => {
    for (const name of [
      "کتاب\u200Cخانه",
      "ශ්\u200Dරී ලංකා",
      "👩\u200D💻 Dev",
      "🏳\uFE0F\u200D🌈",
      // The flag of England: a black flag and tag characters.
      "🏴\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}",
    ]) {
      assert.equal(collapseDisplayText(name), name);
    }
  });

  test("removes invisible and direction-changing characters without a space", () => {
    assert.equal(collapseDisplayText("Ex\u00ADample"), "Example");
    assert.equal(collapseDisplayText("a\u202Eb"), "ab");
    assert.equal(collapseDisplayText("\uFEFFAcme\u2066 Inc\u2069\u200E"), "Acme Inc");
    assert.equal(collapseDisplayText("a \u200F b"), "a b");
  });

  test("puts each run of whitespace, controls and zero-width spaces on one line as one space", () => {
    assert.equal(collapseDisplayText("Tab\there\nnew\u200Bline"), "Tab here new line");
    assert.equal(collapseDisplayText(" \r\n Acme\u2028\u2029Corp\u0000 "), "Acme Corp");
  });

  test("is in NFC", () => {
    assert.equal(collapseDisplayText("Cafe\u0301"), "Café");
  });
});

describe("displayName", () => {
  test("keeps a name that fits as it is", () => {
    const name = "کتاب\u200Cخانه ශ්\u200Dරී ලංකා 👩\u200D💻";
    assert.equal(displayName(name, 60), name);
  });

  test("cuts a long name between characters as a reader sees them", () => {
    const cut = displayName(`${"a".repeat(8)}👩\u200D💻`, 12);
    assert.equal(cut, `${"a".repeat(8)}…`, "not half an emoji sequence");
    assert.equal(displayName("Bartholomew Quincy", 10), "Bartholom…");
  });
});
