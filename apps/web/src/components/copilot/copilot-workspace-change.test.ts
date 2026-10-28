import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { EveMessage } from "eve/react";

import { workspaceChangesIn } from "./copilot-workspace-change";

const assistant = (parts: EveMessage["parts"]): EveMessage => ({
  id: crypto.randomUUID(),
  parts,
  role: "assistant",
});

const toolPart = (
  toolName: string,
  toolCallId: string,
  state: "input-available" | "output-available" | "output-error",
): EveMessage["parts"][number] => {
  if (state === "output-available") {
    return { input: {}, output: { left: true }, state, toolCallId, toolName, type: "dynamic-tool" };
  }
  if (state === "output-error") {
    return { errorText: "No", input: {}, state, toolCallId, toolName, type: "dynamic-tool" };
  }
  return { input: {}, state, toolCallId, toolName, type: "dynamic-tool" };
};

describe("workspaceChangesIn", () => {
  test("finds the finished calls that left or deleted the workspace, and only those", () => {
    const messages = [
      assistant([
        toolPart("workspace_leave", "leave-1", "output-available"),
        toolPart("workspace_delete", "delete-1", "input-available"),
        toolPart("workspace_delete", "delete-2", "output-error"),
        toolPart("workspace_rename", "rename-1", "output-available"),
      ]),
      assistant([toolPart("workspace_delete", "delete-3", "output-available")]),
    ];
    assert.deepEqual(workspaceChangesIn(messages), ["leave-1", "delete-3"]);
    assert.deepEqual(workspaceChangesIn([]), []);
  });
});
