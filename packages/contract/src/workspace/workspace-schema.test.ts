import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { WORKSPACE_NAME_MAX_LENGTH } from "./display-name";
import { deleteWorkspaceInput, roleInSentence, workspaceNameInput } from "./workspace-schema";

describe("roleInSentence", () => {
  test("uses the right article", () => {
    assert.equal(roleInSentence("member"), "a member");
    assert.equal(roleInSentence("admin"), "an admin");
    assert.equal(roleInSentence("owner"), "an owner");
    assert.equal(roleInSentence("viewer"), "a viewer");
  });
});

const nameIssues = (name: string) =>
  workspaceNameInput.safeParse({ name }).error?.issues.map((issue) => [issue.path, issue.message]);

describe("workspaceNameInput", () => {
  test("parses a name as it is stored: one line, whitespace runs one space, ends trimmed", () => {
    assert.deepEqual(workspaceNameInput.parse({ name: "  Side\tproject " }), {
      name: "Side project",
    });
    assert.deepEqual(
      workspaceNameInput.parse({ name: "Acme\n\nACTION REQUIRED:\u2028 visit\r\nnow\u200B" }),
      { name: "Acme ACTION REQUIRED: visit now" },
    );
    assert.deepEqual(workspaceNameInput.parse({ name: "Acme\u200D" }), { name: "Acme\u200D" });
  });

  test("counts the characters stored, not the ones typed", () => {
    const stored = "a".repeat(WORKSPACE_NAME_MAX_LENGTH - 2);
    assert.deepEqual(workspaceNameInput.parse({ name: `${stored}${" ".repeat(40)}b` }), {
      name: `${stored} b`,
    });
    assert.deepEqual(nameIssues("a".repeat(WORKSPACE_NAME_MAX_LENGTH + 1)), [
      [["name"], `A workspace name takes at most ${WORKSPACE_NAME_MAX_LENGTH} characters`],
    ]);
  });

  test("refuses a name with nothing visible in it", () => {
    for (const name of ["", " \n\t ", "\u200D", "\uFE0F", "\u3164"]) {
      assert.deepEqual(
        nameIssues(name),
        [[["name"], "A workspace name needs something visible in it"]],
        JSON.stringify(name),
      );
    }
  });

  test("a delete's confirmation is taken as typed: the service compares it with the name", () => {
    const typed = ` ${"a".repeat(WORKSPACE_NAME_MAX_LENGTH + 1)} `;
    assert.deepEqual(deleteWorkspaceInput.parse({ confirmName: typed }), { confirmName: typed });
  });
});
