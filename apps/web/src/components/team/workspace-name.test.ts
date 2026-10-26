import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  confirmsDeletion,
  deleteConfirmationText,
  MAX_WORKSPACE_NAME_LENGTH,
  normalizeWorkspaceName,
  workspaceNameProblem,
} from "./workspace-name";

test("runs of spaces, tabs and newlines become one space, and the ends are trimmed", () => {
  assert.equal(normalizeWorkspaceName("  Second  Space  "), "Second Space");
  assert.equal(normalizeWorkspaceName("Second\tSpace"), "Second Space");
  assert.equal(normalizeWorkspaceName("Second\r\n\nSpace\n"), "Second Space");
  assert.equal(normalizeWorkspaceName("Second 　Space"), "Second Space");
});

test("control and zero-width characters count as whitespace", () => {
  assert.equal(normalizeWorkspaceName("Second​Space"), "Second Space");
  assert.equal(normalizeWorkspaceName("﻿Second ​ Space\u0000"), "Second Space");
  assert.equal(normalizeWorkspaceName("​​"), "");
});

test("a name already normalized is unchanged", () => {
  assert.equal(normalizeWorkspaceName("Acme Inc."), "Acme Inc.");
  assert.equal(normalizeWorkspaceName("🚀 Rocket Team"), "🚀 Rocket Team");
});

test("names are checked after normalizing: empty, too long, or fine", () => {
  assert.equal(workspaceNameProblem(normalizeWorkspaceName(" \t ")), "empty");
  assert.equal(workspaceNameProblem("a".repeat(MAX_WORKSPACE_NAME_LENGTH)), null);
  assert.equal(workspaceNameProblem("a".repeat(MAX_WORKSPACE_NAME_LENGTH + 1)), "too-long");
  // Whitespace that collapses doesn't count against the limit.
  const padded = `${"a".repeat(30)}${" ".repeat(20)}${"b".repeat(29)}`;
  assert.equal(workspaceNameProblem(normalizeWorkspaceName(padded)), null);
});

test("a name typed back in another Unicode form matches the one shown", () => {
  // "Café" with a precomposed é, and with "e" plus a combining acute accent.
  assert.equal(normalizeWorkspaceName("Café"), normalizeWorkspaceName("Café"));
});

test("joiners inside words and emoji are kept", () => {
  // Persian, with a zero-width non-joiner between its two parts.
  assert.equal(normalizeWorkspaceName("کتاب‌خانه"), "کتاب‌خانه");
  // A zero-width-joined emoji.
  assert.equal(normalizeWorkspaceName("\u{1F469}‍\u{1F4BB} Dev"), "\u{1F469}‍\u{1F4BB} Dev");
});

test("a name with nothing a reader sees is as empty as no name", () => {
  for (const name of ["\u200D", "\u{E0041}\u{E0042}", "\uFE0F", "\u3164"]) {
    assert.equal(workspaceNameProblem(normalizeWorkspaceName(name)), "empty", JSON.stringify(name));
  }
  assert.equal(workspaceNameProblem(normalizeWorkspaceName("Acme\u200D")), null);
});

describe("deleting a workspace", () => {
  const slug = "acme-x7k2";

  test("a name that shows as nothing asks for the slug", () => {
    for (const name of ["", "\u200D", "\u{E0041}", "\u200B"]) {
      assert.equal(deleteConfirmationText({ name, slug }), slug, JSON.stringify(name));
    }
  });

  test("a name cut short with an ellipsis asks for the slug", () => {
    assert.equal(deleteConfirmationText({ name: `${"m".repeat(59)}…`, slug }), slug);
  });

  test("a name that shows is confirmed by the name", () => {
    assert.equal(deleteConfirmationText({ name: "Acme\u200D", slug }), "Acme\u200D");
    assert.equal(
      deleteConfirmationText({ name: "\u{1F469}\u200D\u{1F4BB} Team", slug }),
      "\u{1F469}\u200D\u{1F4BB} Team",
    );
    assert.equal(deleteConfirmationText({ name: "  Second  Space ", slug }), "Second Space");
  });

  test("typing what the name shows confirms it, characters nobody sees aside", () => {
    assert.equal(confirmsDeletion("Acme", "Acme\u200D"), true);
    assert.equal(confirmsDeletion("Acme\u200D", "Acme\u200D"), true);
    assert.equal(
      confirmsDeletion("\u{1F469}\u200D\u{1F4BB} Team", "\u{1F469}\u200D\u{1F4BB} Team"),
      true,
    );
    assert.equal(confirmsDeletion("Second Space", "Second Space"), true);
    // Letters that render blank (a Hangul filler, the braille blank) can't be typed back either.
    assert.equal(confirmsDeletion("Acme", "Acmeㅤ"), true);
    assert.equal(confirmsDeletion("Acme", "Ac⠀me"), true);
    // Combining marks still count: they show on the letter they sit on.
    assert.equal(confirmsDeletion("Cafe", "Café"), false);
    assert.equal(confirmsDeletion(slug, slug), true);
  });

  test("never an empty match, nor a partial one", () => {
    assert.equal(confirmsDeletion("", "Acme"), false);
    assert.equal(confirmsDeletion("\u200D", "\u200D"), false);
    assert.equal(confirmsDeletion("Acm", "Acme"), false);
    assert.equal(confirmsDeletion("acme", "Acme"), false);
    assert.equal(confirmsDeletion("acme", slug), false);
  });
});
