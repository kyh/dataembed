import assert from "node:assert/strict";
import { test } from "node:test";

import {
  collapseDisplayText,
  WORKSPACE_NAME_MAX_LENGTH,
} from "@repo/contract/workspace/display-name";

import { workspaceNameProblem } from "./workspace-name";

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
