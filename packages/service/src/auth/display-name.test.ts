import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  collapseDisplayText,
  confirmsWorkspaceName,
  displayName,
  emailLocalPart,
  hasVisibleText,
  WORKSPACE_NAME_MAX_LENGTH,
  workspaceNameProblem,
} from "@repo/contract/workspace/display-name";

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
    assert.equal(displayName("a".repeat(60), 60), "a".repeat(60), "exactly the limit");
  });

  test("cuts a long name between characters as a reader sees them", () => {
    const cut = displayName(`${"a".repeat(8)}👩\u200D💻`, 12);
    assert.equal(cut, `${"a".repeat(8)}…`, "not half an emoji sequence");
    assert.equal(displayName("Bartholomew Quincy", 10), "Bartholom…");
  });
});

describe("hasVisibleText", () => {
  test("is false for a name made only of characters that render as nothing", () => {
    for (const name of [
      "",
      " ",
      "\u200D",
      "\u200C\u200D",
      "\uFE0F",
      "\u{E0041}\u{E0042}",
      "\u034F",
      "\u{1D173}",
      "\u115F\u1160",
      "\u3164",
      "\uFFA0",
      "\u2800",
      // A combining mark with nothing to sit on.
      " \u0301",
    ]) {
      assert.equal(hasVisibleText(name), false, JSON.stringify(name));
    }
  });

  test("is true once anything shows, joiners and all", () => {
    for (const name of [
      "Acme\u200D",
      "👩\u200D💻",
      "کتاب\u200Cخانه",
      "ශ්\u200Dරී ලංකා",
      "🏴\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}",
      "a",
    ]) {
      assert.equal(hasVisibleText(name), true, JSON.stringify(name));
    }
  });
});

describe("emailLocalPart", () => {
  test("is the part before the last @", () => {
    assert.equal(emailLocalPart("ada.lovelace@example.com"), "ada.lovelace");
    assert.equal(emailLocalPart('"a@b"@example.com'), '"a@b"');
    assert.equal(emailLocalPart("no-at-sign"), "no-at-sign");
  });
});

describe("confirmsWorkspaceName", () => {
  test("typing what the name shows confirms it, characters nobody sees aside", () => {
    assert.equal(confirmsWorkspaceName("Acme", "Acme\u200D"), true);
    assert.equal(confirmsWorkspaceName("Acme\u200D", "Acme\u200D"), true);
    assert.equal(
      confirmsWorkspaceName("\u{1F469}\u200D\u{1F4BB} Team", "\u{1F469}\u200D\u{1F4BB} Team"),
      true,
    );
    // Spacing a page collapses needn't be typed, in either text.
    assert.equal(confirmsWorkspaceName(" Second  Space ", "Second Space"), true);
    assert.equal(confirmsWorkspaceName("Second Space", "Second\tSpace"), true);
    // Letters that render blank (a Hangul filler, the braille blank) can't be typed back either.
    assert.equal(confirmsWorkspaceName("Acme", "Acme\u3164"), true);
    assert.equal(confirmsWorkspaceName("Acme", "Ac\u2800me"), true);
    // Combining marks still count: they show on the letter they sit on.
    assert.equal(confirmsWorkspaceName("Cafe", "Café"), false);
    // A name typed back in another Unicode form matches.
    assert.equal(confirmsWorkspaceName("Cafe\u0301", "Café"), true);
  });

  test("never an empty match, nor a partial or differently cased one", () => {
    assert.equal(confirmsWorkspaceName("", "Acme"), false);
    assert.equal(confirmsWorkspaceName("\u200D", "\u200D"), false);
    assert.equal(confirmsWorkspaceName("Acm", "Acme"), false);
    assert.equal(confirmsWorkspaceName("acme", "Acme"), false);
  });
});

describe("workspaceNameProblem", () => {
  test("names are checked as stored: empty, too long, or fine", () => {
    assert.equal(workspaceNameProblem(collapseDisplayText(" \t ")), "empty");
    assert.equal(workspaceNameProblem("a".repeat(WORKSPACE_NAME_MAX_LENGTH)), null);
    assert.equal(workspaceNameProblem("a".repeat(WORKSPACE_NAME_MAX_LENGTH + 1)), "too-long");
    // Whitespace that collapses doesn't count against the limit.
    const padded = `${"a".repeat(30)}${" ".repeat(20)}${"b".repeat(29)}`;
    assert.equal(workspaceNameProblem(collapseDisplayText(padded)), null);
  });

  test("a name with nothing a reader sees is as empty as no name", () => {
    for (const name of ["\u200D", "\u{E0041}\u{E0042}", "\uFE0F", "\u3164"]) {
      assert.equal(workspaceNameProblem(collapseDisplayText(name)), "empty", JSON.stringify(name));
    }
    assert.equal(workspaceNameProblem(collapseDisplayText("Acme\u200D")), null);
  });
});
