import assert from "node:assert/strict";
import { test } from "node:test";

import {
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
